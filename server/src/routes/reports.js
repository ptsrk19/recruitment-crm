const router = require("express").Router();
const prisma = require("../lib/prisma");
const { auth } = require("../middleware/auth");
const { daysBetween, todayStr } = require("../lib/dates");

router.use(auth);

const STAGES = ["CV Submitted", "Screening", "Interview", "Offer", "Placed", "Rejected", "Withdrawn"];

// Financial and organisation-wide reports are restricted to administrators.
const ADMIN_ONLY_REPORTS = new Set(["placements", "invoices", "clients", "recruiterPerformance", "ageing"]);

// Field catalog is explicit: only safe, useful business fields are exportable.
// Raw file bytes, authentication secrets and password hashes are never report fields.
const FIELD_CONFIG = {
  organizations: { model:"organization", root:true, fields:{ id:"id",name:"name",gstin:"gstin",pan:"pan",address:"address",email:"email",phone:"phone",bank:"bank",accountNo:"accountNo",ifsc:"ifsc",sacCode:"sacCode",logoDataUrl:"logoDataUrl",invoiceAccentColor:"invoiceAccentColor",invoiceFontFamily:"invoiceFontFamily",invoiceShowLogo:"invoiceShowLogo",invoiceShowStamp:"invoiceShowStamp",invoiceFooterNote:"invoiceFooterNote",invoiceServiceDesc:"invoiceServiceDesc",createdAt:"createdAt" } },
  users: { model:"user", include:{client:true}, fields:{ id:"id",role:"role",name:"name",email:"email",client:"client.name",clientId:"clientId",createdAt:"createdAt" } },
  files: { model:"fileAsset", fields:{ id:"id",filename:"filename",mimeType:"mimeType",size:"size",createdAt:"createdAt" } },
  candidates: {
    model: "candidate", include: { client: true, job: true, recruiter: { select: { id: true, name: true, email: true } } },
    recruiter: true,
    fields: {
      id:"id", name:"name", email:"email", phone:"phone", role:"role", status:"status", client:"client.name",
      job:"job.title", recruiter:"recruiter.name", aiScore:"aiScore", tags:"tags", notes:"notes",
      currentCtc:"currentCtc", expectedCtc:"expectedCtc", yearsExperience:"yearsExperience",
      noticePeriod:"noticePeriod", noticePeriodOther:"noticePeriodOther", lastWorkingDate:"lastWorkingDate",
      offerDoj:"offerDoj", offeredCtc:"offeredCtc", confirmedDoj:"confirmedDoj", isDuplicate:"isDuplicate",
      cvFileId:"cvFileId", videoFileId:"videoFileId", createdAt:"createdAt", clientId:"clientId", jobId:"jobId", recruiterId:"recruiterId"
    }
  },
  jobs: {
    model: "job", include: { client: true }, recruiter: true,
    fields: {
      id:"id", title:"title", client:"client.name", clientId:"clientId", status:"status", salaryMin:"salaryMin",
      salaryMax:"salaryMax", location:"location", description:"description", workMode:"workMode",
      openPositions:"openPositions", closedPositions:"closedPositions", noticePeriodDays:"noticePeriodDays",
      needByDate:"needByDate", experienceMin:"experienceMin", experienceMax:"experienceMax", skills:"skills",
      postedByClient:"postedByClient", assignedRecruiters:"assignedRecruiters", closureLog:"closureLog", createdAt:"createdAt"
    }
  },
  clients: {
    model:"client", fields: {
      id:"id", name:"name", contact:"contact", email:"email", phone:"phone", industry:"industry", gstin:"gstin",
      billingAddress:"billingAddress", billingRate:"billingRate", useBins:"useBins", ctcBins:"ctcBins",
      paymentTerms:"paymentTerms", invoiceTrigger:"invoiceTrigger", invoiceTriggerDays:"invoiceTriggerDays",
      msaExpiry:"msaExpiry", msaFileId:"msaFileId", createdAt:"createdAt"
    }
  },
  placements: {
    model:"placement", include:{candidate:true,client:true,job:true,invoice:true},
    fields:{
      id:"id", candidate:"candidate.name", client:"client.name", job:"job.title", candidateId:"candidateId",
      clientId:"clientId", jobId:"jobId", ctc:"ctc", billingType:"billingType", billingRate:"billingRate",
      fee:"fee", startDate:"startDate", billRaiseDate:"billRaiseDate", placedAt:"placedAt",
      invoiceStatus:"invoiceStatus", feedback:"feedback", invoiceNo:"invoice.invoiceNo", invoiceTotal:"invoice.totalAmount"
    }
  },
  invoices: {
    model:"invoice", include:{client:true,candidate:true,placement:true,payments:true},
    fields:{
      id:"id", invoiceNo:"invoiceNo", placementId:"placementId", client:"client.name", candidate:"candidate.name",
      clientId:"clientId", candidateId:"candidateId", jobId:"jobId", ctc:"ctc", billingType:"billingType",
      billingRate:"billingRate", feeAmount:"feeAmount", taxType:"taxType", sgst:"sgst", cgst:"cgst", igst:"igst",
      totalAmount:"totalAmount", amountReceived:"_amountReceived", outstandingAmount:"_outstandingAmount",
      status:"status", published:"published", issuedAt:"issuedAt", dueDate:"dueDate", notes:"notes",
      sacCode:"sacCode", billingAddress:"billingAddress", clientGstin:"clientGstin"
    }
  },
  payments: {
    model:"invoicePayment", include:{invoice:{include:{client:true,candidate:true}}},
    fields:{
      id:"id", invoiceId:"invoiceId", invoiceNo:"invoice.invoiceNo", client:"invoice.client.name",
      candidate:"invoice.candidate.name", amount:"amount", paymentDate:"paymentDate",
      referenceNo:"referenceNo", notes:"notes", createdById:"createdById", createdAt:"createdAt"
    }
  },
  interviews: {
    model:"interview", include:{candidate:true,client:true,job:true},
    fields:{
      id:"id", candidate:"candidate.name", client:"client.name", job:"job.title", candidateId:"candidateId",
      clientId:"clientId", jobId:"jobId", scheduledAt:"scheduledAt", mode:"mode", round:"round",
      notes:"notes", status:"status"
    }
  },
  activities: {
    model:"activity", fields:{
      id:"id", type:"type", candidateId:"candidateId", jobId:"jobId", date:"date", note:"note",
      byClient:"byClient", byRecruiter:"byRecruiter", createdAt:"createdAt"
    }
  }
};

function valueAt(record, path) {
  if (path === "_amountReceived") return (record.payments || []).reduce((sum,p)=>sum+Number(p.amount||0),0);
  if (path === "_outstandingAmount") return Math.max(0,Number(record.totalAmount||0)-(record.payments||[]).reduce((sum,p)=>sum+Number(p.amount||0),0));
  return path.split(".").reduce((value,key)=>value == null ? "" : value[key],record) ?? "";
}
function fieldCatalog(role) {
  const kinds = role === "ADMIN" ? Object.keys(FIELD_CONFIG) : ["candidates","jobs"];
  return Object.fromEntries(kinds.map(kind => {
    let fields = Object.keys(FIELD_CONFIG[kind].fields);
    if (role === "RECRUITER") {
      const hidden = kind === "candidates" ? ["client","clientId","recruiterId","cvFileId","videoFileId"] : ["client","clientId","assignedRecruiters"];
      fields = fields.filter(field => !hidden.includes(field));
    }
    return [kind,fields];
  }));
}
function scopedWhere(kind, req) {
  const where = kind === "organizations" ? { id:req.user.orgId } : { orgId:req.user.orgId };
  if (req.user.role === "RECRUITER") {
    if (kind === "candidates") where.recruiterId = req.user.id;
    if (kind === "jobs") where.assignedRecruiters = { has:req.user.id };
  }
  return where;
}
async function buildCustomRows(req, kind, fields, filters={}) {
  const config = FIELD_CONFIG[kind];
  const where = scopedWhere(kind,req);
  if (kind === "candidates" && filters.status) where.status = String(filters.status);
  if (kind === "jobs" && filters.status) where.status = String(filters.status);
  const query = { where };
  if (config.include) query.include = config.include;
  const records = await prisma[config.model].findMany(query);
  return [fields, ...records.map(record => fields.map(field => valueAt(record,config.fields[field])))];
}

router.get("/fields", (req,res) => {
  if (req.user.role === "CLIENT") return res.status(403).json({error:"Custom reports aren't available in the client portal."});
  res.json(fieldCatalog(req.user.role));
});

router.post("/custom", async (req,res) => {
  if (req.user.role === "CLIENT") return res.status(403).json({error:"Custom reports aren't available in the client portal."});
  const {kind,filters={}} = req.body || {};
  const allowed = fieldCatalog(req.user.role)[kind];
  if (!allowed) return res.status(400).json({error:"Report type isn't available for your role."});
  const fields = Array.isArray(req.body.fields) ? req.body.fields.filter((field,index,array)=>allowed.includes(field) && array.indexOf(field)===index) : [];
  if (!fields.length) return res.status(400).json({error:"Select at least one report field."});
  res.json(await buildCustomRows(req,kind,fields,filters));
});

// Templates belong to the signed-in user and organisation. The server revalidates
// role permissions on every read/write, so a crafted request cannot expose admin fields.
router.get("/templates", async (req,res) => {
  if (req.user.role === "CLIENT") return res.status(403).json({error:"Not available"});
  const templates = await prisma.reportTemplate.findMany({where:{orgId:req.user.orgId,userId:req.user.id},orderBy:{updatedAt:"desc"}});
  res.json(templates);
});
router.post("/templates", async (req,res) => {
  if (req.user.role === "CLIENT") return res.status(403).json({error:"Not available"});
  const {name,kind,fields,filters={}} = req.body || {};
  const allowed = fieldCatalog(req.user.role)[kind];
  const safeFields = Array.isArray(fields) ? fields.filter((f,i,a)=>allowed?.includes(f)&&a.indexOf(f)===i) : [];
  if (!String(name||"").trim() || String(name).trim().length>80 || !allowed || !safeFields.length)
    return res.status(400).json({error:"Enter a template name and select valid fields."});
  const template = await prisma.reportTemplate.create({data:{orgId:req.user.orgId,userId:req.user.id,name:String(name).trim(),kind,fields:safeFields,filters}});
  res.status(201).json(template);
});
router.put("/templates/:id", async (req,res) => {
  if (req.user.role === "CLIENT") return res.status(403).json({error:"Not available"});
  const existing = await prisma.reportTemplate.findFirst({where:{id:req.params.id,orgId:req.user.orgId,userId:req.user.id}});
  if (!existing) return res.status(404).json({error:"Template not found"});
  const kind = req.body.kind || existing.kind, allowed = fieldCatalog(req.user.role)[kind];
  const fields = Array.isArray(req.body.fields) ? req.body.fields.filter((f,i,a)=>allowed?.includes(f)&&a.indexOf(f)===i) : existing.fields;
  const name = req.body.name == null ? existing.name : String(req.body.name).trim();
  if (!allowed || !fields.length || !name || name.length>80) return res.status(400).json({error:"Invalid template details"});
  const template = await prisma.reportTemplate.update({where:{id:existing.id},data:{name,kind,fields,filters:req.body.filters ?? existing.filters}});
  res.json(template);
});
router.delete("/templates/:id", async (req,res) => {
  if (req.user.role === "CLIENT") return res.status(403).json({error:"Not available"});
  const result = await prisma.reportTemplate.deleteMany({where:{id:req.params.id,orgId:req.user.orgId,userId:req.user.id}});
  if (!result.count) return res.status(404).json({error:"Template not found"});
  res.json({ok:true});
});

router.get("/:type", async (req, res) => {
  const { type } = req.params;
  if (req.user.role === "RECRUITER" && ADMIN_ONLY_REPORTS.has(type)) {
    return res.status(403).json({ error: "This report isn't available to recruiters" });
  }
  if (req.user.role === "CLIENT") {
    return res.status(403).json({ error: "Reports aren't available in the client portal" });
  }

  const orgId = req.user.orgId;

  if (type === "candidates") {
    const where = { orgId };
    if (req.user.role === "RECRUITER") where.recruiterId = req.user.id;
    const candidates = await prisma.candidate.findMany({ where, include: { client: true, job: true, recruiter: true, cvFile: { select: { filename: true } } } });
    const hdr = ["Name", "Email", "Phone", "Role", "Status", "Client", "Job", "Recruiter", "AI Score", "CV", "Submission Date", "Tags", "Notes"];
    const rows = candidates.map((c) => [c.name, c.email, c.phone || "", c.role || "", c.status, c.client?.name || "", c.job?.title || "", c.recruiter?.name || "", c.aiScore || "", c.cvFile?.filename || "", c.createdAt, (c.tags || []).join("; "), c.notes || ""]);
    return res.json([hdr, ...rows]);
  }

  if (type === "placements") {
    const placements = await prisma.placement.findMany({ where: { orgId }, include: { candidate: true, client: true, job: true, invoice: true } });
    const hdr = ["Candidate", "Client", "Job", "CTC", "Billing Type", "Billing Rate", "Fee", "GST", "Total Invoice", "Start Date", "Invoice Status", "Placed Date"];
    const rows = placements.map((p) => [p.candidate?.name || "", p.client?.name || "", p.job?.title || "", p.ctc, p.billingType === "FLAT" ? "Flat Fee (₹)" : "Percentage (%)", p.billingRate, p.fee, p.invoice ? p.invoice.sgst + p.invoice.cgst + p.invoice.igst : "", p.invoice?.totalAmount || "", p.startDate, p.invoiceStatus, p.placedAt]);
    return res.json([hdr, ...rows]);
  }

  if (type === "invoices") {
    const invoices = await prisma.invoice.findMany({ where: { orgId }, include: { client: true, candidate: true, payments: true } });
    const hdr = ["Invoice No", "Client", "Candidate", "Issue Date", "Due Date", "CTC", "Billing Type", "Rate/Amount", "Fee", "SGST", "CGST", "IGST", "Total", "Received", "Balance", "Status", "Days Outstanding"];
    const rows = invoices.map((inv) => [inv.invoiceNo, inv.client?.name || "", inv.candidate?.name || "", inv.issuedAt, inv.dueDate, inv.ctc, inv.billingType === "FLAT" ? "Flat Fee (₹)" : "Percentage (%)", inv.billingRate, inv.feeAmount, inv.sgst, inv.cgst, inv.igst, inv.totalAmount, inv.payments.reduce((sum,p)=>sum+p.amount,0), Math.max(0,inv.totalAmount-inv.payments.reduce((sum,p)=>sum+p.amount,0)), inv.status, inv.issuedAt ? daysBetween(inv.issuedAt, todayStr()) : 0]);
    return res.json([hdr, ...rows]);
  }

  if (type === "pipeline") {
    const where = { orgId };
    if (req.user.role === "RECRUITER") where.recruiterId = req.user.id;
    const candidates = await prisma.candidate.findMany({ where });
    const hdr = ["Stage", "Count", "% of Total", "Candidates"];
    const rows = STAGES.map((s) => {
      const cands = candidates.filter((c) => c.status === s);
      const pct = candidates.length > 0 ? Math.round((cands.length / candidates.length) * 100) : 0;
      return [s, cands.length, `${pct}%`, cands.map((c) => c.name).join("; ")];
    });
    return res.json([hdr, ...rows]);
  }

  if (type === "clients") {
    const clients = await prisma.client.findMany({ where: { orgId }, include: { jobs: true, candidates: true, invoices: true } });
    const hdr = ["Name", "Contact", "Email", "Industry", "Billing Rate %", "Billing Mode", "Payment Terms", "GSTIN", "MSA Expiry", "Total Jobs", "Total Candidates", "Placed", "Outstanding Invoices (₹)"];
    const rows = clients.map((c) => [c.name, c.contact || "", c.email || "", c.industry || "", c.billingRate, c.useBins ? "CTC Slabs" : "Flat Rate", c.paymentTerms, c.gstin || "", c.msaExpiry || "", c.jobs.length, c.candidates.length, c.candidates.filter((x) => x.status === "Placed").length, c.invoices.filter((i) => i.status !== "Paid").reduce((s, i) => s + (i.totalAmount || 0), 0)]);
    return res.json([hdr, ...rows]);
  }

  if (type === "recruiterPerformance") {
    const recruiters = await prisma.user.findMany({ where: { orgId, role: "RECRUITER" } });
    const hdr = ["Recruiter", "Email", "Total Submissions", "In Pipeline", "Placed", "Rejected/Withdrawn", "Avg AI Score"];
    const rows = await Promise.all(
      recruiters.map(async (r) => {
        const cands = await prisma.candidate.findMany({ where: { orgId, recruiterId: r.id } });
        const placed = cands.filter((c) => c.status === "Placed").length;
        const rejected = cands.filter((c) => ["Rejected", "Withdrawn"].includes(c.status)).length;
        const inPipeline = cands.filter((c) => !["Placed", "Rejected", "Withdrawn"].includes(c.status)).length;
        const scores = cands.filter((c) => c.aiScore).map((c) => c.aiScore);
        const avgScore = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : "-";
        return [r.name, r.email, cands.length, inPipeline, placed, rejected, avgScore];
      })
    );
    return res.json([hdr, ...rows]);
  }

  if (type === "ageing") {
    const invoices = await prisma.invoice.findMany({ where: { orgId, status: { not: "Paid" } }, include: { client: true, payments: true } });
    const hdr = ["Invoice No", "Client", "Invoice Total", "Received", "Balance", "Issue Date", "Due Date", "Days Overdue", "Bucket", "Status"];
    const rows = invoices.map((inv) => {
      const days = inv.dueDate ? Math.max(0, daysBetween(inv.dueDate, todayStr())) : 0;
      const bucket = days <= 30 ? "0-30 days" : days <= 60 ? "31-60 days" : days <= 90 ? "61-90 days" : "90+ days";
      const received = inv.payments.reduce((sum,p)=>sum+p.amount,0); return [inv.invoiceNo, inv.client?.name || "", inv.totalAmount, received, Math.max(0,inv.totalAmount-received), inv.issuedAt, inv.dueDate, days, bucket, inv.status];
    });
    return res.json([hdr, ...rows]);
  }

  res.status(404).json({ error: "Unknown report type" });
});

module.exports = router;
