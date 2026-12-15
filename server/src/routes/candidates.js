const router = require("express").Router();
const multer = require("multer");
const prisma = require("../lib/prisma");
const { auth, requireRole } = require("../middleware/auth");
const { todayStr, addDays } = require("../lib/dates");
const { computeFee } = require("../lib/billing");
const { extractDocumentText, screenCvAgainstJob } = require("../lib/cv-screening");

router.use(auth);

// BUG FIXED: the original app base64-encoded every CV/MSA/interview PDF and
// stuffed it into the SAME JSON blob as all the app's other data, saved under
// one storage key with a 5MB total cap — a handful of resumes would silently
// blow past that limit and the save would fail with no user-visible error.
// Files now live in their own FileAsset rows in Postgres, fetched on demand
// via /files/:id, so the size of your data has nothing to do with how many
// CVs you've uploaded. We still cap individual uploads at 8MB.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });

function scopeWhere(req) {
  const where = { orgId: req.user.orgId };
  if (req.user.role === "CLIENT") where.clientId = req.user.clientId;
  if (req.user.role === "RECRUITER") where.recruiterId = req.user.id;
  return where;
}

const includeFiles = { cvFile: { select: { id: true, filename: true, mimeType: true, size: true } }, videoFile: { select: { id: true, filename: true, mimeType: true, size: true } } };

router.get("/", async (req, res) => {
  const candidates = await prisma.candidate.findMany({ where: scopeWhere(req), include: includeFiles, orderBy: { createdAt: "desc" } });
  res.json(candidates);
});

router.post("/", requireRole("ADMIN", "RECRUITER"), async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.name || !b.email) return res.status(400).json({ error: "Candidate name and email are required" });
    if (b.status === "Offer" && (!b.clientId || !b.jobId || !(Number(b.offeredCtc || b.expectedCtc) > 0) || !b.offerDoj)) {
      return res.status(400).json({ error: "To save a candidate at Offer stage, select a client and job, and enter expected DOJ and expected/offered CTC." });
    }
    if (b.status === "Placed" && (!b.clientId || !b.jobId || !(Number(b.offeredCtc) > 0) || !b.confirmedDoj)) {
      return res.status(400).json({ error: "To add a candidate as Placed, select a client and job, and enter offered CTC and confirmed DOJ." });
    }

    const c = await prisma.$transaction(async (tx) => {
      if (b.clientId && b.jobId) {
        const job = await tx.job.findFirst({ where: { id: b.jobId, orgId: req.user.orgId, clientId: b.clientId } });
        if (!job) {
          const error = new Error("The selected job does not belong to the selected client.");
          error.status = 400;
          throw error;
        }
      }

      const recruiterId = req.user.role === "RECRUITER" ? req.user.id : b.recruiterId || null;
      const candidate = await tx.candidate.create({
        data: {
          orgId: req.user.orgId,
          clientId: b.clientId || null,
          jobId: b.jobId || null,
          recruiterId,
          name: b.name.trim(),
          email: b.email.trim(),
          phone: b.phone || null,
          role: b.role || null,
          status: b.status || "CV Submitted",
          aiScore: b.aiScore ? Number(b.aiScore) : null,
          tags: Array.isArray(b.tags) ? b.tags : [],
          notes: b.notes || null,
          currentCtc: b.currentCtc != null && b.currentCtc !== "" ? Number(b.currentCtc) : null,
          yearsExperience: b.yearsExperience != null && b.yearsExperience !== "" ? Number(b.yearsExperience) : null,
          expectedCtc: b.expectedCtc != null && b.expectedCtc !== "" ? Number(b.expectedCtc) : null,
          noticePeriod: b.noticePeriod || null,
          noticePeriodOther: b.noticePeriodOther || null,
          lastWorkingDate: b.lastWorkingDate || null,
          offerDoj: b.offerDoj || null,
          offeredCtc: b.offeredCtc != null && b.offeredCtc !== "" ? Number(b.offeredCtc) : null,
          confirmedDoj: b.confirmedDoj || null,
          createdAt: b.createdAt || todayStr(),
        },
        include: includeFiles,
      });

      await tx.activity.create({
        data: { orgId: req.user.orgId, type: "CV Submitted", candidateId: candidate.id, jobId: candidate.jobId, date: candidate.createdAt, note: `${candidate.name} submitted`, byRecruiter: req.user.role === "RECRUITER" },
      });

      if (candidate.status === "Placed") {
        const client = await tx.client.findFirst({ where: { id: candidate.clientId, orgId: req.user.orgId } });
        if (!client) throw new Error("Candidate client was not found.");
        const ctc = Number(candidate.offeredCtc || candidate.expectedCtc);
        const doj = candidate.confirmedDoj || candidate.offerDoj;
        const { fee, billingType, billingRate } = computeFee(client, ctc);
        const billRaiseDate = client.invoiceTrigger === "DAYS_AFTER_JOINING"
          ? addDays(doj, Math.max(0, Number(client.invoiceTriggerDays) || 0)) : doj;
        await tx.placement.create({ data: { orgId: req.user.orgId, candidateId: candidate.id, jobId: candidate.jobId, clientId: candidate.clientId, ctc, billingType, billingRate, fee, startDate: doj, billRaiseDate, placedAt: todayStr() } });
      }
      return candidate;
    });

    res.status(201).json(c);
  } catch (err) {
    console.error("[POST /api/candidates] Candidate submission failed:", err);
    res.status(err.status || 500).json({
      error: err.status ? err.message : "Candidate could not be submitted. Please try again. If this continues, contact your administrator.",
    });
  }
});

async function loadScoped(req) {
  return prisma.candidate.findFirst({ where: { id: req.params.id, ...scopeWhere(req) } });
}

router.put("/:id", requireRole("ADMIN", "RECRUITER"), async (req, res) => {
  const existing = await loadScoped(req);
  if (!existing) return res.status(404).json({ error: "Candidate not found" });
  const b = req.body || {};
  if (b.status === "Offer") {
    const clientId = b.clientId !== undefined ? b.clientId : existing.clientId;
    const jobId = b.jobId !== undefined ? b.jobId : existing.jobId;
    const ctc = Number(b.offeredCtc ?? existing.offeredCtc ?? b.expectedCtc ?? existing.expectedCtc ?? 0);
    const doj = b.offerDoj ?? existing.offerDoj;
    if (!clientId || !jobId || !ctc || !doj) return res.status(400).json({ error: "To save a candidate at Offer stage, select a client and job, and enter expected DOJ and expected/offered CTC." });
  }
  if (b.status === "Placed" && existing.status !== "Placed") {
    const clientId = b.clientId !== undefined ? b.clientId : existing.clientId;
    const jobId = b.jobId !== undefined ? b.jobId : existing.jobId;
    const ctc = Number(b.offeredCtc ?? existing.offeredCtc ?? 0);
    const doj = b.confirmedDoj ?? existing.confirmedDoj;
    if (!clientId || !jobId || !ctc || !doj) return res.status(400).json({ error: "To mark a candidate Placed, select a client and job, and enter offered CTC and confirmed DOJ." });
  }
  const nextClientId = b.clientId !== undefined ? b.clientId : existing.clientId;
  const nextJobId = b.jobId !== undefined ? b.jobId : existing.jobId;
  if (nextClientId && nextJobId) {
    const job = await prisma.job.findFirst({ where: { id: nextJobId, orgId: req.user.orgId, clientId: nextClientId } });
    if (!job) return res.status(400).json({ error: "The selected job does not belong to the selected client." });
  }
  const c = await prisma.candidate.update({
    where: { id: existing.id },
    data: {
      name: b.name ?? existing.name,
      email: b.email ?? existing.email,
      phone: b.phone ?? existing.phone,
      role: b.role ?? existing.role,
      status: b.status ?? existing.status,
      clientId: b.clientId !== undefined ? b.clientId || null : existing.clientId,
      jobId: b.jobId !== undefined ? b.jobId || null : existing.jobId,
      recruiterId: req.user.role === "ADMIN" && b.recruiterId !== undefined ? b.recruiterId || null : existing.recruiterId,
      aiScore: b.aiScore !== undefined ? (b.aiScore ? Number(b.aiScore) : null) : existing.aiScore,
      tags: b.tags ?? existing.tags,
      notes: b.notes ?? existing.notes,
      currentCtc: b.currentCtc !== undefined ? (b.currentCtc === "" || b.currentCtc == null ? null : Number(b.currentCtc)) : existing.currentCtc,
      yearsExperience: b.yearsExperience !== undefined ? (b.yearsExperience === "" || b.yearsExperience == null ? null : Number(b.yearsExperience)) : existing.yearsExperience,
      expectedCtc: b.expectedCtc !== undefined ? (b.expectedCtc === "" || b.expectedCtc == null ? null : Number(b.expectedCtc)) : existing.expectedCtc,
      noticePeriod: b.noticePeriod ?? existing.noticePeriod,
      noticePeriodOther: b.noticePeriodOther ?? existing.noticePeriodOther,
      lastWorkingDate: b.lastWorkingDate ?? existing.lastWorkingDate,
      offerDoj: b.offerDoj ?? existing.offerDoj,
      offeredCtc: b.offeredCtc !== undefined ? (b.offeredCtc === "" || b.offeredCtc == null ? null : Number(b.offeredCtc)) : existing.offeredCtc,
      confirmedDoj: b.confirmedDoj ?? existing.confirmedDoj,
    },
    include: includeFiles,
  });
  if (b.status === "Placed" && existing.status !== "Placed") {
    const candidate = await prisma.candidate.findUnique({ where: { id: c.id } });
    const clientId = candidate.clientId;
    const jobId = candidate.jobId;
    const ctc = Number(candidate.offeredCtc || 0);
    const doj = candidate.confirmedDoj;
    const prior = await prisma.placement.findFirst({ where: { orgId: req.user.orgId, candidateId: c.id } });
    if (!prior) {
      const client = await prisma.client.findFirst({ where: { id: clientId, orgId: req.user.orgId } });
      if (!client) return res.status(400).json({ error: "Candidate client was not found." });
      const { fee, billingType, billingRate } = computeFee(client, ctc);
      const billRaiseDate = client.invoiceTrigger === "DAYS_AFTER_JOINING"
        ? addDays(doj, Math.max(0, Number(client.invoiceTriggerDays) || 0))
        : doj;
      await prisma.placement.create({ data: {
        orgId: req.user.orgId, candidateId: c.id, jobId, clientId,
        ctc, billingType, billingRate, fee, startDate: doj, billRaiseDate,
        placedAt: todayStr(), feedback: null,
      }});
    }
  }
  res.json(c);
});


router.post("/:id/screen", requireRole("ADMIN", "RECRUITER"), async (req, res) => {
  const candidate = await loadScoped(req);
  if (!candidate) return res.status(404).json({ error: "Candidate not found" });
  if (!candidate.cvFileId) return res.status(400).json({ error: "Upload a CV before screening" });
  if (!candidate.jobId) return res.status(400).json({ error: "Assign the candidate to a job before screening" });
  const job = await prisma.job.findFirst({ where: { id: candidate.jobId, orgId: req.user.orgId, ...(req.user.role === "RECRUITER" ? { assignedRecruiters: { has: req.user.id } } : {}) } });
  if (!job) return res.status(404).json({ error: "Assigned job not found" });
  const result = screenCvAgainstJob(candidate.cvText || "", job.jdText || "", candidate, job);
  const updated = await prisma.candidate.update({ where: { id: candidate.id }, data: { screeningScore: result.score, screeningDetails: result } });
  res.json({ screeningScore: updated.screeningScore, screeningDetails: updated.screeningDetails });
});

// CLIENT-only: flag a submission as a duplicate (scoped to their own candidates).
router.post("/:id/flag-duplicate", requireRole("CLIENT"), async (req, res) => {
  const existing = await loadScoped(req);
  if (!existing) return res.status(404).json({ error: "Candidate not found" });
  const c = await prisma.candidate.update({ where: { id: existing.id }, data: { isDuplicate: true } });
  await prisma.activity.create({
    data: { orgId: req.user.orgId, type: "Marked Duplicate", candidateId: c.id, jobId: c.jobId, date: todayStr(), note: `${c.name} flagged as duplicate by client`, byClient: true },
  });
  res.json(c);
});

router.delete("/:id", requireRole("ADMIN"), async (req, res) => {
  const existing = await prisma.candidate.findFirst({ where: { id: req.params.id, orgId: req.user.orgId } });
  if (!existing) return res.status(404).json({ error: "Candidate not found" });
  await prisma.candidate.delete({ where: { id: existing.id } });
  res.json({ ok: true });
});

// ── File upload / download ──────────────────────────────────────────────────
async function handleUpload(req, res, field) {
  const existing = await loadScoped(req);
  if (!existing) return res.status(404).json({ error: "Candidate not found" });
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });
  if (field === "cv") {
    const ext = (req.file.originalname || "").toLowerCase().split(".").pop();
    if (!["pdf", "doc", "docx"].includes(ext)) return res.status(400).json({ error: "CV must be a PDF or Word document (.pdf, .doc, .docx)." });
    const mimeAllowed = ["application/pdf", "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/octet-stream"];
    if (!mimeAllowed.includes(req.file.mimetype)) return res.status(400).json({ error: "Unsupported CV file type." });
  }
  const ext = (req.file.originalname || "").toLowerCase().split(".").pop();
  const extractedText = field === "cv" ? await extractDocumentText(req.file.buffer, ext) : "";
  const file = await prisma.fileAsset.create({
    data: { orgId: req.user.orgId, filename: req.file.originalname, mimeType: req.file.mimetype, size: req.file.size, data: req.file.buffer },
  });
  const fkField = field === "cv" ? "cvFileId" : "videoFileId";
  const updated = await prisma.candidate.update({ where: { id: existing.id }, data: { [fkField]: file.id, ...(field === "cv" ? { cvText: extractedText || null } : {}) } });
  if (field === "cv" && updated.jobId) {
    const job = await prisma.job.findFirst({ where: { id: updated.jobId, orgId: req.user.orgId, ...(req.user.role === "RECRUITER" ? { assignedRecruiters: { has: req.user.id } } : {}) } });
    if (job) { const result = screenCvAgainstJob(extractedText || "", job.jdText || "", updated, job); await prisma.candidate.update({ where: { id: updated.id }, data: { screeningScore: result.score, screeningDetails: result } }); }
  }
  res.status(201).json({ id: file.id, filename: file.filename, mimeType: file.mimeType, size: file.size });
}

router.post("/:id/cv", requireRole("ADMIN", "RECRUITER"), upload.single("file"), (req, res) => handleUpload(req, res, "cv"));
router.post("/:id/video", requireRole("ADMIN", "RECRUITER"), upload.single("file"), (req, res) => handleUpload(req, res, "video"));

module.exports = router;
