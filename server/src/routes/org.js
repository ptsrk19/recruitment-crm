const router = require("express").Router();
const prisma = require("../lib/prisma");
const { auth, requireRole } = require("../middleware/auth");

router.use(auth);

router.get("/", async (req, res) => {
  const org = await prisma.organization.findUnique({ where: { id: req.user.orgId } });
  if (!org) return res.status(404).json({ error: "Organization not found" });
  res.json(org);
});

router.put("/", requireRole("ADMIN"), async (req, res) => {
  const b = req.body || {};
  const gstin=String(b.gstin||"").trim().toUpperCase();
  const stateCode=String(b.gstStateCode||"").trim();
  const fy=Number(b.financialYearStartMonth)||4;
  if(gstin&&!/^[0-9]{2}[A-Z0-9]{13}$/.test(gstin)) return res.status(400).json({error:"Enter a valid 15-character GSTIN."});
  if(gstin&&(!/^\\d{2}$/.test(stateCode)||gstin.slice(0,2)!==stateCode)) return res.status(400).json({error:"GSTIN first two digits must match the selected GST registration state."});
  if(stateCode&&!/^\\d{2}$/.test(stateCode)) return res.status(400).json({error:"Select a valid two-digit GST state code."});
  if(fy<1||fy>12) return res.status(400).json({error:"Financial year start month must be between 1 and 12."});
  const org = await prisma.organization.update({
    where: { id: req.user.orgId },
    data: {
      name: b.name,
      gstin: gstin || null,
      gstStateCode: b.gstStateCode || null,
      gstStateName: b.gstStateName || null,
      gstRegistrationType: "REGULAR",
      financialYearStartMonth: fy,
      pan: b.pan || null,
      address: b.address || null,
      email: b.email || null,
      phone: b.phone || null,
      bank: b.bank || null,
      accountNo: b.accountNo || null,
      ifsc: b.ifsc || null,
      sacCode: b.sacCode || "998513",
      logoDataUrl: b.logoDataUrl ?? undefined,
      invoiceAccentColor: b.invoiceAccentColor || "#1E1B4B",
      invoiceFontFamily: b.invoiceFontFamily || "'Segoe UI',Arial,sans-serif",
      invoiceShowLogo: b.invoiceShowLogo !== false,
      invoiceShowStamp: b.invoiceShowStamp !== false,
      invoiceFooterNote: b.invoiceFooterNote || null,
      invoiceServiceDesc: b.invoiceServiceDesc || null,
    },
  });
  res.json(org);
});

module.exports = router;
