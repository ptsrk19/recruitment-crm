const router = require("express").Router();
const prisma = require("../lib/prisma");
const { auth, requireRole } = require("../middleware/auth");
const { computeGst } = require("../lib/gst");
const { todayStr } = require("../lib/dates");
const { buildInvoiceHTML } = require("../lib/invoiceHtml");

router.use(auth);
const ACCOUNT_SEEDS = [
  ["1010","Bank","ASSET"],["1000","Cash","ASSET"],["1100","Trade receivables","ASSET"],
  ["2100","Output CGST","LIABILITY"],["2110","Output SGST","LIABILITY"],["2120","Output IGST","LIABILITY"],
  ["4000","Recruitment service income","INCOME"]
];
async function ensureAccountingAccounts(tx,orgId){
  for(const [code,name,type] of ACCOUNT_SEEDS) await tx.ledgerAccount.upsert({where:{orgId_code:{orgId,code}},create:{orgId,code,name,type,isSystem:true},update:{}});
}
async function postInvoiceJournal(tx,{orgId,userId,date,description,sourceType,sourceId,lines}){
  const debit=Number(lines.reduce((a,l)=>a+Number(l.debit||0),0).toFixed(2));
  const credit=Number(lines.reduce((a,l)=>a+Number(l.credit||0),0).toFixed(2));
  if(Math.abs(debit-credit)>0.01||debit<=0) throw new Error("Accounting journal is not balanced.");
  const existing=await tx.journalEntry.findFirst({where:{orgId,sourceType,sourceId,status:"POSTED"}});
  if(existing) return existing;
  const count=await tx.journalEntry.count({where:{orgId}});
  return tx.journalEntry.create({data:{orgId,createdById:userId,entryNo:"JV-"+String(count+1).padStart(6,"0"),entryDate:date,description,sourceType,sourceId,
    lines:{create:await Promise.all(lines.map(async l=>{const a=await tx.ledgerAccount.findUnique({where:{orgId_code:{orgId,code:l.code}}});if(!a)throw new Error("Missing ledger account "+l.code);return {accountId:a.id,debit:Number(l.debit||0),credit:Number(l.credit||0),partyName:l.partyName||null};}))}}});
}


router.get("/", async (req, res) => {
  const where = { orgId: req.user.orgId };
  if (req.user.role === "CLIENT") {
    if (!req.user.clientId) return res.json([]);
    where.clientId = req.user.clientId;
    where.published = true; // clients only ever see published invoices
  }
  if (req.user.role === "RECRUITER") return res.status(403).json({ error: "Recruiters don't have access to invoices" });
  const invoices = await prisma.invoice.findMany({ where, include: { payments: { orderBy: { paymentDate: "asc" } } }, orderBy: { issuedAt: "desc" } });
  res.json(invoices);
});

async function loadScoped(req) {
  const where = { id: req.params.id, orgId: req.user.orgId };
  if (req.user.role === "CLIENT") { where.clientId = req.user.clientId; where.published = true; }
  return prisma.invoice.findFirst({ where });
}

router.put("/:id", requireRole("ADMIN"), async (req, res) => {
  const existing = await prisma.invoice.findFirst({ where: { id: req.params.id, orgId: req.user.orgId } });
  if (!existing) return res.status(404).json({ error: "Invoice not found" });
  const b = req.body || {};
  if(existing.published && ["ctc","billingType","billingRate","issuedAt","clientGstin"].some(k=>b[k]!==undefined)) return res.status(409).json({error:"Published invoice financial details are locked because they have already been posted to the accounting ledger. Use a credit note/adjustment workflow."});
  if(b.status==="Paid"&&existing.status!=="Paid") return res.status(400).json({error:"Do not mark an invoice paid manually. Record the actual receipt so the bank/cash and ledger entries are created."});
  if (b.invoiceNo !== undefined && !String(b.invoiceNo).trim()) return res.status(400).json({ error: "Invoice number cannot be empty." });
  if (b.issuedAt !== undefined && !/^\\d{4}-\\d{2}-\\d{2}$/.test(String(b.issuedAt))) return res.status(400).json({ error: "Enter a valid invoice date." });

  // Recompute GST server-side whenever ctc/billingRate/status change, using the
  // same state-aware logic as generation — never trust a client-supplied total.
  const ctc = b.ctc !== undefined ? Number(b.ctc) || 0 : existing.ctc;
  const billingType = b.billingType ?? existing.billingType ?? "PERCENTAGE";
  const billingRate = b.billingRate !== undefined ? Number(b.billingRate) || 0 : existing.billingRate;
  // billingRate means "percent of CTC" when PERCENTAGE, or "flat fee in ₹" when FLAT.
  const feeAmount = billingType === "FLAT" ? billingRate : (ctc * billingRate) / 100;
  const client = await prisma.client.findFirst({ where: { id: existing.clientId, orgId: req.user.orgId } });
  const org = await prisma.organization.findUnique({ where: { id: req.user.orgId } });
  const gst = computeGst(feeAmount, org.gstin, b.clientGstin ?? existing.clientGstin ?? client?.gstin);

  const invoice = await prisma.invoice.update({
    where: { id: existing.id },
    data: {
      ctc,
      billingType,
      billingRate,
      feeAmount,
      taxType: gst.taxType,
      sgst: gst.sgst,
      cgst: gst.cgst,
      igst: gst.igst,
      totalAmount: gst.totalAmount,
      invoiceNo: b.invoiceNo !== undefined ? String(b.invoiceNo).trim() : existing.invoiceNo,
      issuedAt: b.issuedAt !== undefined ? String(b.issuedAt) : existing.issuedAt,
      status: b.status ?? existing.status,
      dueDate: b.dueDate ?? existing.dueDate,
      notes: b.notes ?? existing.notes,
      sacCode: b.sacCode ?? existing.sacCode,
      billingAddress: b.billingAddress ?? existing.billingAddress,
      clientGstin: b.clientGstin ?? existing.clientGstin,
    },
  });

  if (b.status) {
    const placementStatus = b.status === "Paid" ? "Paid" : invoice.published ? "Published" : "Draft";
    await prisma.placement.update({ where: { id: invoice.placementId }, data: { invoiceStatus: placementStatus } }).catch(() => {});
  }
  res.json(invoice);
});

router.post("/:id/payments", requireRole("ADMIN"), async (req, res) => {
  const invoice = await prisma.invoice.findFirst({ where: { id: req.params.id, orgId: req.user.orgId } });
  if (!invoice) return res.status(404).json({ error: "Invoice not found" });
  if(!invoice.published) return res.status(409).json({error:"Publish the invoice before recording a customer receipt."});
  const b = req.body || {};
  const amount = Number(b.amount);
  const paymentDate = String(b.paymentDate || "");
  const referenceNo = String(b.referenceNo || "").trim();
  const bankAccountId = String(b.bankAccountId || "").trim();
  if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ error: "Enter a valid payment amount." });
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(paymentDate) || Number.isNaN(Date.parse(paymentDate + "T00:00:00Z")) || new Date(paymentDate + "T00:00:00Z").toISOString().slice(0,10) !== paymentDate) return res.status(400).json({ error: "Enter a valid payment date." });
  if (bankAccountId && !referenceNo) return res.status(400).json({ error: "Enter the bank reference number / UTR for this receipt." });
  const payments = await prisma.invoicePayment.findMany({ where: { orgId: req.user.orgId, invoiceId: invoice.id } });
  const alreadyPaid = payments.reduce((sum, p) => sum + p.amount, 0);
  const remaining = Math.max(0, invoice.totalAmount - alreadyPaid);
  if (amount > remaining + 0.01) return res.status(400).json({ error: "Payment exceeds the outstanding invoice balance." });
  const bank=bankAccountId?await prisma.bankAccount.findFirst({where:{id:bankAccountId,orgId:req.user.orgId}}):null;
  if(b.bankAccountId&&!bank) return res.status(400).json({error:"Selected bank account is not valid for this organisation."});
  const newPaid = alreadyPaid + amount;
  const status = newPaid >= invoice.totalAmount - 0.01 ? "Paid" : "Unpaid";
  const result=await prisma.$transaction(async tx=>{
    await ensureAccountingAccounts(tx,req.user.orgId);
    const payment=await tx.invoicePayment.create({data:{orgId:req.user.orgId,invoiceId:invoice.id,amount,paymentDate,referenceNo,bankAccountId:bank?.id||null,notes:b.notes||null,createdById:req.user.id}});
    const receiptEntry=await postInvoiceJournal(tx,{orgId:req.user.orgId,userId:req.user.id,date:paymentDate,description:"Receipt against invoice "+invoice.invoiceNo,sourceType:"INVOICE_RECEIPT",sourceId:payment.id,lines:[{code:bank?(bank.ledgerAccountCode||"1010"):"1000",debit:amount,partyName:invoice.invoiceNo},{code:"1100",credit:amount,partyName:invoice.invoiceNo}]});
    if(bank) await tx.bankTransaction.create({data:{orgId:req.user.orgId,bankAccountId:bank.id,txnDate:paymentDate,description:"Invoice receipt "+invoice.invoiceNo,reference:referenceNo,amount,source:"MANUAL",journalEntryId:receiptEntry.id}});
    await tx.invoice.update({where:{id:invoice.id},data:{status}});
    return payment;
  });
  await prisma.placement.update({ where: { id: invoice.placementId }, data: { invoiceStatus: status } }).catch(() => {});
  res.status(201).json({ payment:result, paidAmount:newPaid, outstandingAmount:Math.max(0,invoice.totalAmount-newPaid), status });
});

router.post("/accounting/sync-published", requireRole("ADMIN"), async (req,res) => {
  const invoices=await prisma.invoice.findMany({where:{orgId:req.user.orgId,published:true}});
  let posted=0,alreadyPosted=0;
  try{
    await prisma.$transaction(async tx=>{
      await ensureAccountingAccounts(tx,req.user.orgId);
      for(const invoice of invoices){
        const exists=await tx.journalEntry.findFirst({where:{orgId:req.user.orgId,sourceType:"SALES_INVOICE",sourceId:invoice.id,status:"POSTED"}});
        if(exists){alreadyPosted++;continue;}
        await postInvoiceJournal(tx,{orgId:req.user.orgId,userId:req.user.id,date:invoice.issuedAt,description:"Sales invoice "+invoice.invoiceNo,sourceType:"SALES_INVOICE",sourceId:invoice.id,lines:[
          {code:"1100",debit:invoice.totalAmount,partyName:invoice.invoiceNo},
          {code:"4000",credit:invoice.feeAmount,partyName:invoice.invoiceNo},
          {code:"2100",credit:invoice.cgst},{code:"2110",credit:invoice.sgst},{code:"2120",credit:invoice.igst}
        ].filter(x=>Number(x.debit||0)!==0||Number(x.credit||0)!==0)});
        posted++;
      }
    });
    res.json({posted,alreadyPosted,total:invoices.length});
  }catch(e){res.status(400).json({error:e.message||"Could not sync published invoices"});}
});
router.post("/:id/publish", requireRole("ADMIN"), async (req, res) => {
  const existing = await prisma.invoice.findFirst({ where: { id: req.params.id, orgId: req.user.orgId } });
  if (!existing) return res.status(404).json({ error: "Invoice not found" });
  if (existing.published) return res.status(409).json({ error: "This invoice is already published" });
  const invoice = await prisma.$transaction(async tx=>{
    const published=await tx.invoice.update({ where: { id: existing.id }, data: { published: true, status: "Unpaid" } });
    await ensureAccountingAccounts(tx,req.user.orgId);
    await postInvoiceJournal(tx,{orgId:req.user.orgId,userId:req.user.id,date:published.issuedAt,description:"Sales invoice "+published.invoiceNo,sourceType:"SALES_INVOICE",sourceId:published.id,lines:[
      {code:"1100",debit:published.totalAmount,partyName:published.invoiceNo},
      {code:"4000",credit:published.feeAmount,partyName:published.invoiceNo},
      {code:"2100",credit:published.cgst},{code:"2110",credit:published.sgst},{code:"2120",credit:published.igst}
    ].filter(x=>Number(x.debit||0)!==0||Number(x.credit||0)!==0)});
    return published;
  });
  await prisma.placement.update({ where: { id: invoice.placementId }, data: { invoiceStatus: "Published" } });
  res.json(invoice);
});

router.delete("/:id", requireRole("ADMIN"), async (req, res) => {
  const existing = await prisma.invoice.findFirst({ where: { id: req.params.id, orgId: req.user.orgId } });
  if (!existing) return res.status(404).json({ error: "Invoice not found" });
  if(existing.published) return res.status(409).json({error:"Published invoices cannot be deleted. Record a credit note or reversal instead."});
  await prisma.invoice.delete({ where: { id: existing.id } });
  await prisma.placement.update({ where: { id: existing.placementId }, data: { invoiceStatus: "Draft" } }).catch(() => {});
  res.json({ ok: true });
});

router.get("/:id/html", async (req, res) => {
  const invoice = await loadScoped(req);
  if (!invoice) return res.status(404).send("Invoice not found");
  const [org, client, candidate, job] = await Promise.all([
    prisma.organization.findUnique({ where: { id: req.user.orgId } }),
    prisma.client.findUnique({ where: { id: invoice.clientId } }),
    prisma.candidate.findUnique({ where: { id: invoice.candidateId } }),
    invoice.jobId ? prisma.job.findUnique({ where: { id: invoice.jobId } }) : null,
  ]);
  const html = buildInvoiceHTML({ invoice, org, client, candidate, job, forPrint: true });
  res.setHeader("Content-Type", "text/html");
  res.send(html);
});

module.exports = router;
