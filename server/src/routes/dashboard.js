const router = require("express").Router();
const prisma = require("../lib/prisma");
const { auth } = require("../middleware/auth");
const { todayStr, daysBetween, addDays } = require("../lib/dates");
const { computeFee } = require("../lib/billing");

router.use(auth);

const STAGES = ["CV Submitted", "Screening", "Interview", "Offer", "Placed", "Rejected", "Withdrawn"];

router.get("/", async (req, res) => {
  const orgId = req.user.orgId;
  const today = todayStr();
  const thisMonth = today.slice(0, 7);

  const candWhere = { orgId };
  const jobWhere = { orgId };
  const invWhere = { orgId };
  if (req.user.role === "CLIENT") {
    if (!req.user.clientId) return res.json({ empty: true });
    candWhere.clientId = req.user.clientId;
    jobWhere.clientId = req.user.clientId;
    invWhere.clientId = req.user.clientId;
    invWhere.published = true;
  }
  if (req.user.role === "RECRUITER") {
    candWhere.recruiterId = req.user.id;
    jobWhere.assignedRecruiters = { has: req.user.id };
  }

  const [candidates, jobs, invoices, clients, activities, interviews, placements] = await Promise.all([
    prisma.candidate.findMany({ where: candWhere }),
    prisma.job.findMany({ where: jobWhere }),
    req.user.role === "RECRUITER" ? [] : prisma.invoice.findMany({ where: invWhere, include: { payments: true } }),
    req.user.role === "ADMIN" ? prisma.client.findMany({ where: { orgId } }) : [],
    req.user.role === "ADMIN" ? prisma.activity.findMany({ where: { orgId }, orderBy: { date: "desc" }, take: 6 }) : [],
    prisma.interview.findMany({ where: req.user.role === "CLIENT" ? { orgId, clientId: req.user.clientId } : { orgId } }),
    req.user.role === "ADMIN" ? prisma.placement.findMany({ where: { orgId }, include: { candidate: true, client: true, invoice: true } }) : [],
  ]);

  const pipeline = STAGES.map((s) => ({ stage: s, count: candidates.filter((c) => c.status === s).length }));
  const todayCands = candidates.filter((c) => c.createdAt === today);
  const overdueInv = invoices.filter((i) => i.status !== "Paid" && i.dueDate && i.dueDate < today);
  const dueInv = invoices.filter((i) => i.status !== "Paid" && i.dueDate && i.dueDate >= today);
  const unpaidInv = invoices.filter((i) => i.status !== "Paid");
  const receivedFor = (i) => (i.payments || []).reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const balanceFor = (i) => Math.max(0, Number(i.totalAmount || 0) - receivedFor(i));
  const totalOutstanding = unpaidInv.reduce((s, i) => s + balanceFor(i), 0);
  const totalCollected = invoices.reduce((s, i) => s + receivedFor(i), 0);
  const msaExpiring = clients.filter((c) => c.msaExpiry && daysBetween(today, c.msaExpiry) <= 60 && daysBetween(today, c.msaExpiry) >= 0);
  const ivToday = interviews.filter((i) => i.scheduledAt?.startsWith(today)).length;
  const ivMonth = interviews.filter((i) => i.scheduledAt?.startsWith(thisMonth)).length;

  // Revenue pipeline always uses the same MSA fee calculator as placements/invoices.
  const monthMap = new Map();
  const addPipeline = (date, amount, type) => {
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(amount)) return;
    const month = date.slice(0, 7);
    if (!monthMap.has(month)) monthMap.set(month, { month, expected: 0, confirmed: 0 });
    monthMap.get(month)[type] += amount;
  };
  const clientById = new Map(clients.map(c => [c.id, c]));
  for (const c of candidates.filter(x => x.status === "Offer")) {
    const cl = clientById.get(c.clientId);
    const ctc = Number(c.offeredCtc || c.expectedCtc || 0);
    if (!cl || !ctc || !c.offerDoj) continue;
    const fee = computeFee(cl, ctc).fee;
    const date = cl.invoiceTrigger === "DAYS_AFTER_JOINING"
      ? addDays(c.offerDoj, Math.max(0, Number(cl.invoiceTriggerDays) || 0))
      : c.offerDoj;
    addPipeline(date, fee, "expected");
  }
  for (const p of placements) {
    if (p.invoice) continue;
    const cl = p.client;
    const date = p.billRaiseDate || (cl?.invoiceTrigger === "DAYS_AFTER_JOINING"
      ? addDays(p.startDate, Math.max(0, Number(cl.invoiceTriggerDays) || 0))
      : p.startDate);
    addPipeline(date, Number(computeFee(cl, p.ctc).fee || 0), "confirmed");
  }
  const billingPipeline = [...monthMap.values()].sort((a,b) => a.month.localeCompare(b.month));
  const billingQueue = placements.filter(p => !p.invoice).map(p => ({
    placementId: p.id, candidateName: p.candidate?.name || "Candidate",
    clientName: p.client?.name || "Client", doj: p.startDate,
    billRaiseDate: p.billRaiseDate || p.startDate, fee: computeFee(p.client, p.ctc).fee,
  })).sort((a,b) => String(a.billRaiseDate).localeCompare(String(b.billRaiseDate)));

  res.json({
    openJobs: jobs.filter((j) => j.status === "Open").length,
    totalCandidates: candidates.length,
    placedCandidates: candidates.filter((c) => c.status === "Placed").length,
    todayCandidates: todayCands.length,
    pipeline,
    overdueInvoices: overdueInv.length,
    dueInvoices: dueInv.length,
    overdueInvoiceList: overdueInv.map(i => ({...i, receivedAmount: receivedFor(i), balanceAmount: balanceFor(i)})),
    dueInvoiceList: dueInv.map(i => ({...i, receivedAmount: receivedFor(i), balanceAmount: balanceFor(i)})),
    overdueAmount: overdueInv.reduce((s, i) => s + balanceFor(i), 0),
    unpaidInvoices: unpaidInv,
    totalOutstanding,
    totalCollected,
    msaExpiring: msaExpiring.map((c) => ({ id: c.id, name: c.name, msaExpiry: c.msaExpiry })),
    recentActivities: activities,
    interviewsToday: ivToday,
    interviewsThisMonth: ivMonth,
    today,
    billingPipeline,
    billingQueue,
    expectedPipelineTotal: billingPipeline.reduce((sum, m) => sum + m.expected, 0),
    confirmedPipelineTotal: billingPipeline.reduce((sum, m) => sum + m.confirmed, 0),
  });
});

module.exports = router;
