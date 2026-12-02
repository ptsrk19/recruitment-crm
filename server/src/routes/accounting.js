const router = require("express").Router();
const { todayStr } = require("../lib/dates");
const prisma = require("../lib/prisma");
const { auth, requireRole } = require("../middleware/auth");

router.use(auth);
router.use((req,res,next)=>req.path==="/my-payslips"?next():requireRole("ADMIN")(req,res,next));
const org = (req) => req.user.orgId;
const n = (v) => Number(v || 0);
const money = (v) => Math.round((n(v) + Number.EPSILON) * 100) / 100;

const DEFAULT_ACCOUNTS = [
  ["1000","Cash","ASSET"],["1010","Bank","ASSET"],["1100","Trade receivables","ASSET"],
  ["1200","Input CGST","ASSET"],["1210","Input SGST","ASSET"],["1220","Input IGST","ASSET"],
  ["2000","Trade payables","LIABILITY"],["2100","Output CGST","LIABILITY"],["2110","Output SGST","LIABILITY"],["2120","Output IGST","LIABILITY"],
  ["2200","Loans payable","LIABILITY"],["3000","Partner capital","EQUITY"],["3010","Partner drawings","EQUITY"],["3990","Opening balance equity","EQUITY"],
  ["4000","Recruitment service income","INCOME"],["5000","Operating expenses","EXPENSE"],["5010","Salaries","EXPENSE"],
  ["5020","Interest expense","EXPENSE"],["5030","Purchases","EXPENSE"]
];
async function ensureAccounts(tx, orgId) {
  for (const [code,name,type] of DEFAULT_ACCOUNTS) {
    await tx.ledgerAccount.upsert({where:{orgId_code:{orgId,code}},create:{orgId,code,name,type,isSystem:true},update:{}});
  }
}
async function accountId(tx, orgId, code) {
  const a = await tx.ledgerAccount.findUnique({where:{orgId_code:{orgId,code}}});
  if (!a) throw new Error("Required ledger account is missing: "+code);
  return a.id;
}
async function postJournal(tx, req, {date,description,sourceType,sourceId,lines}) {
  const debit = money(lines.reduce((s,l)=>s+n(l.debit),0));
  const credit = money(lines.reduce((s,l)=>s+n(l.credit),0));
  if (!lines.length || Math.abs(debit-credit)>0.01 || debit<=0) throw new Error("Journal entry must have equal, positive debit and credit totals.");
  const count = await tx.journalEntry.count({where:{orgId:org(req)}});
  return tx.journalEntry.create({data:{
    orgId:org(req),entryNo:"JV-"+String(count+1).padStart(6,"0"),entryDate:date,
    description,sourceType,sourceId,createdById:req.user.id,
    lines:{create:await Promise.all(lines.map(async l=>({accountId:await accountId(tx,org(req),l.code),debit:money(l.debit),credit:money(l.credit),narration:l.narration||null,partyName:l.partyName||null})))}
  },include:{lines:{include:{account:true}}}});
}
router.get("/bootstrap", async (req,res) => {
  await ensureAccounts(prisma,org(req));
  const [accounts,banks,partners,suppliers,loans] = await Promise.all([
    prisma.ledgerAccount.findMany({where:{orgId:org(req),isActive:true},orderBy:{code:"asc"}}),
    prisma.bankAccount.findMany({where:{orgId:org(req),isActive:true},orderBy:{name:"asc"}}),
    prisma.accountingPartner.findMany({where:{orgId:org(req)},orderBy:{name:"asc"}}),
    prisma.accountingSupplier.findMany({where:{orgId:org(req)},orderBy:{name:"asc"}}),
    prisma.accountingLoan.findMany({where:{orgId:org(req),isActive:true},orderBy:{lenderName:"asc"}})
  ]);
  res.json({accounts,banks,partners,suppliers,loans});
});
router.get("/ledger", async (req,res) => {
  const where={orgId:org(req),status:"POSTED"};
  if(req.query.from||req.query.to) where.entryDate={...(req.query.from?{gte:String(req.query.from)}:{}),...(req.query.to?{lte:String(req.query.to)}:{})};
  const entries=await prisma.journalEntry.findMany({where,include:{lines:{include:{account:true}}},orderBy:[{entryDate:"asc"},{entryNo:"asc"}]});
  res.json(entries);
});
router.post("/accounts", async (req,res) => {
  const {code,name,type}=req.body||{};
  if(!/^\d{3,8}$/.test(String(code||""))||!String(name||"").trim()||!["ASSET","LIABILITY","EQUITY","INCOME","EXPENSE"].includes(type)) return res.status(400).json({error:"Enter a valid account code, name and account type."});
  try { const a=await prisma.ledgerAccount.create({data:{orgId:org(req),code:String(code),name:String(name).trim(),type}}); res.status(201).json(a); }
  catch(e){res.status(409).json({error:"Account code already exists or is invalid."});}
});
router.post("/banks", async (req,res) => {
  const b=req.body||{};
  if(!b.name||!b.bankName) return res.status(400).json({error:"Account name and bank name are required."});
  const bank=await prisma.$transaction(async tx=>{
    await ensureAccounts(tx,org(req));
    const count=await tx.bankAccount.count({where:{orgId:org(req)}});
    const code="10"+String(count+1).padStart(4,"0");
    await tx.ledgerAccount.create({data:{orgId:org(req),code,name:"Bank - "+String(b.name),type:"ASSET"}});
    const opening=money(b.openingBalance);
    if(opening<0) throw new Error("Opening balance cannot be negative. Record an overdraft as a separate loan/liability.");
    const bankRecord=await tx.bankAccount.create({data:{orgId:org(req),name:String(b.name),bankName:String(b.bankName),accountNumberMasked:b.accountNumber?String(b.accountNumber).slice(-4).padStart(String(b.accountNumber).length,"•"):null,ifsc:b.ifsc||null,openingBalance:opening,ledgerAccountCode:code}});
    if(opening>0){
      const entry=await postJournal(tx,req,{date:todayStr(),description:"Opening balance - "+String(b.name),sourceType:"OPENING_BALANCE",sourceId:bankRecord.id,lines:[{code,debit:opening},{code:"3990",credit:opening}]});
    }
    return bankRecord;
  });
  res.status(201).json(bank);
});
router.get("/banks/:id/transactions", async (req,res) => {
  const bank=await prisma.bankAccount.findFirst({where:{id:req.params.id,orgId:org(req)}});
  if(!bank) return res.status(404).json({error:"Bank account not found"});
  res.json(await prisma.bankTransaction.findMany({where:{orgId:org(req),bankAccountId:bank.id},orderBy:{txnDate:"desc"}}));
});
router.post("/banks/:id/transactions", async (req,res) => {
  const b=req.body||{}, amount=money(b.amount);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(String(b.txnDate||""))||!b.description||!Number.isFinite(amount)||amount===0) return res.status(400).json({error:"Date, description and non-zero amount are required. Use positive for receipt and negative for payment."});
  const bank=await prisma.bankAccount.findFirst({where:{id:req.params.id,orgId:org(req)}});
  if(!bank) return res.status(404).json({error:"Bank account not found"});
  const counter=await prisma.ledgerAccount.findFirst({where:{orgId:org(req),code:String(b.counterAccountCode||"")}});
  if(!counter) return res.status(400).json({error:"Select a valid counter ledger account."});
  try{
    const result=await prisma.$transaction(async tx=>{
      const bankCode=bank.ledgerAccountCode||"1010";
      const lines=amount>0?[{code:bankCode,debit:Math.abs(amount)},{code:counter.code,credit:Math.abs(amount)}]:[{code:counter.code,debit:Math.abs(amount)},{code:bankCode,credit:Math.abs(amount)}];
      const entry=await postJournal(tx,req,{date:b.txnDate,description:b.description,sourceType:"BANK_TRANSACTION",lines});
      return tx.bankTransaction.create({data:{orgId:org(req),bankAccountId:bank.id,txnDate:b.txnDate,description:b.description,reference:b.reference||null,amount,source:"MANUAL",journalEntryId:entry.id}});
    });
    res.status(201).json(result);
  }catch(e){res.status(400).json({error:e.message||"Unable to post bank transaction"});}
});
router.post("/banks/:id/reconcile", async (req,res) => {
  const ids=Array.isArray(req.body?.transactionIds)?req.body.transactionIds:[];
  const bank=await prisma.bankAccount.findFirst({where:{id:req.params.id,orgId:org(req)}});
  if(!bank) return res.status(404).json({error:"Bank account not found"});
  await prisma.bankTransaction.updateMany({where:{id:{in:ids},orgId:org(req),bankAccountId:bank.id},data:{reconciled:true}});
  res.json({ok:true,updated:ids.length});
});
router.post("/partners", async (req,res) => {
  const b=req.body||{}; if(!String(b.name||"").trim()) return res.status(400).json({error:"Partner name is required"});
  try {
    const created=await prisma.$transaction(async tx=>{
      await ensureAccounts(tx,org(req));
      const count=await tx.accountingPartner.count({where:{orgId:org(req)}});
      const code="31"+String(count+1).padStart(4,"0");
      const account=await tx.ledgerAccount.create({data:{orgId:org(req),code,name:"Partner capital - "+String(b.name).trim(),type:"EQUITY"}});
      const drawingsCode="32"+String(count+1).padStart(4,"0");
      await tx.ledgerAccount.create({data:{orgId:org(req),code:drawingsCode,name:"Partner drawings - "+String(b.name).trim(),type:"EQUITY"}});
      return tx.accountingPartner.create({data:{orgId:org(req),name:String(b.name).trim(),pan:b.pan||null,email:b.email||null,accountCode:account.code,drawingsAccountCode:drawingsCode}});
    });
    res.status(201).json(created);
  } catch(e){res.status(409).json({error:"Could not add partner. Check for duplicate details."});}
});
router.post("/suppliers", async (req,res) => {
  const b=req.body||{}; if(!String(b.name||"").trim()) return res.status(400).json({error:"Supplier name is required"}); if(b.stateCode&&!/^\\d{2}$/.test(String(b.stateCode))) return res.status(400).json({error:"Supplier state code must be two digits."}); if(b.gstin&&(!/^\\d{2}/.test(String(b.gstin))||b.stateCode&&String(b.gstin).slice(0,2)!==String(b.stateCode))) return res.status(400).json({error:"Supplier GSTIN first two digits must match the selected state code."});
  try {
    const created=await prisma.$transaction(async tx=>{
      await ensureAccounts(tx,org(req));
      const count=await tx.accountingSupplier.count({where:{orgId:org(req)}});
      const code="21"+String(count+1).padStart(4,"0");
      const account=await tx.ledgerAccount.create({data:{orgId:org(req),code,name:"Supplier - "+String(b.name).trim(),type:"LIABILITY"}});
      return tx.accountingSupplier.create({data:{orgId:org(req),name:String(b.name).trim(),gstin:b.gstin||null,stateCode:b.stateCode||null,address:b.address||null,accountCode:account.code}});
    });
    res.status(201).json(created);
  } catch(e){res.status(409).json({error:"Could not add supplier."});}
});

// General-purpose posting: EXPENSE, PURCHASE, CAPITAL, LOAN, PAYROLL.
// Each document creates a balanced double-entry journal in the same DB transaction.
router.post("/documents", async (req,res) => {
  const b=req.body||{}, allowed=["EXPENSE","PURCHASE","CAPITAL","DRAWING","LOAN","PAYROLL"];
  const type=String(b.docType||"").toUpperCase(), date=String(b.docDate||"");
  const taxable=money(b.taxableAmount), cgst=money(b.cgst), sgst=money(b.sgst), igst=money(b.igst), total=money(taxable+cgst+sgst+igst);
  if(!allowed.includes(type)||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!b.description||taxable<=0) return res.status(400).json({error:"Document type, valid date, description and positive taxable amount are required."});
  const orgRecord=await prisma.organization.findUnique({where:{id:org(req)}});
  if((cgst||sgst)&&!orgRecord?.gstStateCode) return res.status(400).json({error:"Set the organisation GST registration state before entering GST transactions."});
  if(cgst&&igst||sgst&&igst) return res.status(400).json({error:"A transaction cannot contain both IGST and CGST/SGST."});
  if((type==="CAPITAL"||type==="DRAWING"||type==="LOAN"||type==="PAYROLL")&&(cgst||sgst||igst)) return res.status(400).json({error:"GST amounts are not applicable to capital, drawings, loan or salary journal entries."});
  if(type==="PURCHASE"&&cgst&&sgst&&Math.abs(cgst-sgst)>0.01) return res.status(400).json({error:"For an intra-state purchase, CGST and SGST should be equal."});
  if(type==="PURCHASE"&&((cgst||sgst)&&igst)) return res.status(400).json({error:"Choose either CGST+SGST or IGST for a purchase."});
  const itcEligible=b.itcEligible!==false;
  if((cgst||sgst||igst)&&!itcEligible&&type==="PURCHASE") { /* tax will be included in purchase expense */ }
  const paymentMode=b.paymentMode||"CREDIT", paid=paymentMode==="CREDIT"?0:total;
  const bank=paymentMode==="BANK"&&b.bankAccountId?await prisma.bankAccount.findFirst({where:{id:b.bankAccountId,orgId:org(req)}}):null;
  if(paymentMode==="BANK"&&!bank) return res.status(400).json({error:"Select a valid bank account."});
  const partner=type==="CAPITAL"||type==="DRAWING"?await prisma.accountingPartner.findFirst({where:{orgId:org(req),name:String(b.partyName||"")}}):null;
  const supplier=type==="PURCHASE"?await prisma.accountingSupplier.findFirst({where:{orgId:org(req),name:String(b.partyName||"")}}):null;
  const loan=type==="LOAN"?await prisma.accountingLoan.findFirst({where:{orgId:org(req),lenderName:String(b.partyName||""),isActive:true}}):null;
  if((type==="CAPITAL"||type==="DRAWING")&&!partner) return res.status(400).json({error:"Select an existing partner name in the party field."});
  if(type==="PURCHASE"&&!supplier) return res.status(400).json({error:"Add/select an existing supplier name in the party field."});
  if(type==="PURCHASE"&&(cgst||sgst||igst)){
    if(!supplier.stateCode||!orgRecord?.gstStateCode) return res.status(400).json({error:"Set your organisation GST state and the supplier state before entering purchase GST."});
    if(supplier.stateCode===orgRecord.gstStateCode && (igst>0 || Math.abs(cgst-sgst)>0.01)) return res.status(400).json({error:"Same-state purchase must use equal CGST and SGST, not IGST."});
    if(supplier.stateCode!==orgRecord.gstStateCode && (cgst>0||sgst>0||igst<=0)) return res.status(400).json({error:"Inter-state purchase must use IGST only."});
  }
  if(type==="LOAN"&&!loan) return res.status(400).json({error:"Add/select a loan account (lender) before recording the receipt."});
  if(type==="LOAN"&&paymentMode==="CREDIT") return res.status(400).json({error:"For a loan received, choose Bank or Cash as the receipt mode."});
  if((type==="CAPITAL"||type==="DRAWING")&&paymentMode==="CREDIT") return res.status(400).json({error:"Partner capital and drawings must be recorded through bank or cash."});
  const categoryCode=type==="PAYROLL"?"5010":type==="PURCHASE"?"5030":type==="CAPITAL"?"3000":type==="DRAWING"?"3010":type==="LOAN"?"2200":String(b.expenseAccountCode||"5000");
  try {
    const result=await prisma.$transaction(async tx=>{
      await ensureAccounts(tx,org(req));
      const bankCode=paymentMode==="BANK"?(bank?.ledgerAccountCode||"1010"):paymentMode==="CASH"?"1000":"1010";
      const debitCode=type==="CAPITAL"?bankCode:type==="DRAWING"?(partner?.drawingsAccountCode||"3010"):type==="LOAN"?(bankCode):type==="PAYROLL"?"5010":categoryCode;
      const creditCode=type==="CAPITAL"?(partner?.accountCode||"3000"):type==="DRAWING"?bankCode:type==="LOAN"?(loan?.accountCode||"2200"):type==="PAYROLL"?"2000":(paymentMode==="BANK"?bankCode:paymentMode==="CASH"?"1000":(supplier?.accountCode||"2000"));
      const debitForCapital=type==="CAPITAL"?taxable:taxable;
      const inputTaxLines=itcEligible?[{code:"1200",debit:cgst},{code:"1210",debit:sgst},{code:"1220",debit:igst}]:[];
      const expenseDebit=debitForCapital+(!itcEligible?cgst+sgst+igst:0);
      const lines=[{code:debitCode,debit:expenseDebit,partyName:b.partyName},...inputTaxLines,{code:creditCode,credit:total,partyName:b.partyName}].filter(x=>x.debit||x.credit);
      const entry=await postJournal(tx,req,{date,description:b.description,sourceType:type,lines});
      const doc=await tx.accountingDocument.create({data:{orgId:org(req),docType:type,docNo:String(b.docNo||type+"-"+Date.now()),docDate:date,partyName:b.partyName||null,description:b.description,taxableAmount:taxable,cgst,sgst,igst,totalAmount:total,paidAmount:paid,itcEligible,paymentMode,bankAccountId:bank?.id||null,expenseAccountId:null,journalEntryId:entry.id,status:paymentMode==="CREDIT"?"UNPAID":"PAID",metadata:b.metadata||{},supplierId:supplier?.id||null,createdById:req.user.id}});
      if(bank&&paid) await tx.bankTransaction.create({data:{orgId:org(req),bankAccountId:bank.id,txnDate:date,description:b.description,amount:(type==="CAPITAL"||type==="LOAN")?total:-total,source:"MANUAL",journalEntryId:entry.id}});
      return {doc,entry};
    });
    res.status(201).json(result);
  } catch(e){res.status(400).json({error:e.message||"Could not post accounting document"});}
});
router.get("/documents", async (req,res) => {
  const where={orgId:org(req)};
  if(req.query.type) where.docType=String(req.query.type).toUpperCase();
  res.json(await prisma.accountingDocument.findMany({where,include:{payments:{orderBy:{paymentDate:"asc"}}},orderBy:{docDate:"desc"}}));
});
router.post("/documents/:id/payments", async (req,res)=>{
  const b=req.body||{}, amount=money(b.amount), date=String(b.paymentDate||"");
  const doc=await prisma.accountingDocument.findFirst({where:{id:req.params.id,orgId:org(req)}});
  if(!doc) return res.status(404).json({error:"Accounting document not found."});
  if(doc.paymentMode!=="CREDIT") return res.status(409).json({error:"Only credit documents can receive separate payments."});
  const remaining=money(n(doc.totalAmount)-n(doc.paidAmount));
  if(amount<=0||amount>remaining+0.01||!/^\\d{4}-\\d{2}-\\d{2}$/.test(date)) return res.status(400).json({error:"Enter a valid payment date and amount not exceeding the outstanding balance."});
  const bank=await prisma.bankAccount.findFirst({where:{id:String(b.bankAccountId||""),orgId:org(req)}});
  if(!bank) return res.status(400).json({error:"Select the bank account used for this payment."});
  const supplier=doc.supplierId?await prisma.accountingSupplier.findFirst({where:{id:doc.supplierId,orgId:org(req)}}):null;
  try{
    const result=await prisma.$transaction(async tx=>{
      await ensureAccounts(tx,org(req));
      const entry=await postJournal(tx,req,{date,description:"Payment against "+doc.docNo,sourceType:"ACCOUNTING_PAYMENT",lines:[
        {code:supplier?.accountCode||"2000",debit:amount,partyName:doc.partyName},
        {code:bank.ledgerAccountCode||"1010",credit:amount,partyName:doc.partyName}
      ]});
      const payment=await tx.accountingPayment.create({data:{orgId:org(req),documentId:doc.id,amount,paymentDate:date,reference:b.reference||null,bankAccountId:bank.id,journalEntryId:entry.id}});
      const paid=money(n(doc.paidAmount)+amount);
      const updated=await tx.accountingDocument.update({where:{id:doc.id},data:{paidAmount:paid,status:paid>=n(doc.totalAmount)-0.01?"PAID":"PARTIALLY_PAID"}});
      await tx.bankTransaction.create({data:{orgId:org(req),bankAccountId:bank.id,txnDate:date,description:"Payment against "+doc.docNo,reference:b.reference||null,amount:-amount,source:"MANUAL",journalEntryId:entry.id}});
      return {payment,document:updated,outstanding:money(n(doc.totalAmount)-paid)};
    });
    res.status(201).json(result);
  }catch(e){res.status(400).json({error:e.message||"Unable to record payment"});}
});
router.post("/payroll", async (req,res) => {
  const b=req.body||{}, month=String(b.month||""), userId=String(b.userId||"");
  if(!/^\d{4}-\d{2}$/.test(month)||!userId) return res.status(400).json({error:"Select a recruiter and salary month."});
  const employee=await prisma.user.findFirst({where:{id:userId,orgId:org(req),role:"RECRUITER"}});
  if(!employee) return res.status(404).json({error:"Recruiter not found in this organisation."});
  const existingSlip=await prisma.salarySlip.findFirst({where:{orgId:org(req),userId,month}});
  if(existingSlip) return res.status(409).json({error:"A salary slip already exists for this recruiter and month. Avoid creating a duplicate payroll journal."});
  const basic=money(b.basic), allowances=money(b.allowances), deductions=money(b.deductions), net=money(basic+allowances-deductions);
  if(net<=0) return res.status(400).json({error:"Net salary must be positive."});
  try {
    const slip=await prisma.$transaction(async tx=>{
      await ensureAccounts(tx,org(req));
      const entry=await postJournal(tx,req,{date:month+"-01",description:"Salary "+month+" - "+employee.name,sourceType:"PAYROLL",lines:[{code:"5010",debit:net},{code:"2000",credit:net}]});
      return tx.salarySlip.upsert({where:{orgId_userId_month:{orgId:org(req),userId,month}},create:{orgId:org(req),userId,month,basic,allowances,deductions,netPay:net,status:"DRAFT",journalEntryId:entry.id},update:{basic,allowances,deductions,netPay:net,status:"DRAFT",journalEntryId:entry.id}});
    });
    res.status(201).json(slip);
  } catch(e){res.status(400).json({error:e.message||"Could not create salary slip"});}
});
router.get("/payroll", async (req,res) => res.json(await prisma.salarySlip.findMany({where:{orgId:org(req)},include:{user:{select:{id:true,name:true,email:true}}},orderBy:{month:"desc"}})));
router.post("/payroll/:id/mark-paid", async (req,res) => {
  const slip=await prisma.salarySlip.findFirst({where:{id:req.params.id,orgId:org(req)}});
  if(!slip) return res.status(404).json({error:"Salary slip not found"});
  if(slip.status==="PAID") return res.status(409).json({error:"This salary slip is already marked paid."});
  const bank=await prisma.bankAccount.findFirst({where:{id:String(req.body?.bankAccountId||""),orgId:org(req)}});
  if(!bank) return res.status(400).json({error:"Select the bank account used to pay this salary."});
  const paidDate=String(req.body?.paidDate||new Date().toISOString().slice(0,10));
  if(!/^\\d{4}-\\d{2}-\\d{2}$/.test(paidDate)) return res.status(400).json({error:"Enter a valid payment date."});
  try {
    const result=await prisma.$transaction(async tx=>{
      await ensureAccounts(tx,org(req));
      const entry=await postJournal(tx,req,{date:paidDate,description:"Salary paid "+slip.month,sourceType:"PAYROLL_PAYMENT",sourceId:slip.id,lines:[{code:"2000",debit:n(slip.netPay)},{code:bank.ledgerAccountCode||"1010",credit:n(slip.netPay)}]});
      await tx.bankTransaction.create({data:{orgId:org(req),bankAccountId:bank.id,txnDate:paidDate,description:"Salary payment "+slip.month,amount:-n(slip.netPay),source:"MANUAL",journalEntryId:entry.id}});
      return tx.salarySlip.update({where:{id:slip.id},data:{status:"PAID",paidDate,bankAccountId:bank.id}});
    });
    res.json(result);
  } catch(e){res.status(400).json({error:e.message||"Unable to record salary payment"});}
});
router.get("/my-payslips", async (req,res) => {
  if(req.user.role!=="RECRUITER") return res.status(403).json({error:"Recruiter access only"});
  res.json(await prisma.salarySlip.findMany({where:{orgId:org(req),userId:req.user.id,status:"PAID"},orderBy:{month:"desc"}}));
});
router.get("/loans", async (req,res)=>res.json(await prisma.accountingLoan.findMany({where:{orgId:org(req),isActive:true},orderBy:{lenderName:"asc"}})));
router.post("/loans", async (req,res)=>{
  const b=req.body||{};
  if(!String(b.lenderName||"").trim()) return res.status(400).json({error:"Lender name is required."});
  try{
    const loan=await prisma.$transaction(async tx=>{
      const count=await tx.accountingLoan.count({where:{orgId:org(req)}});
      const code="22"+String(count+1).padStart(4,"0");
      await tx.ledgerAccount.create({data:{orgId:org(req),code,name:"Loan payable - "+String(b.lenderName).trim(),type:"LIABILITY"}});
      return tx.accountingLoan.create({data:{orgId:org(req),lenderName:String(b.lenderName).trim(),loanType:b.loanType||"TERM_LOAN",accountCode:code,reference:b.reference||null,startDate:b.startDate||null}});
    });
    res.status(201).json(loan);
  }catch(e){res.status(409).json({error:"Could not create loan account."});}
});
router.post("/loans/repayment", async (req,res) => {
  const b=req.body||{}, principal=money(b.principal), interest=money(b.interest), date=String(b.date||"");
  const bank=await prisma.bankAccount.findFirst({where:{id:String(b.bankAccountId||""),orgId:org(req)}});
  const loan=await prisma.accountingLoan.findFirst({where:{id:String(b.loanId||""),orgId:org(req),isActive:true}});
  if(!loan||!bank||principal<=0||interest<0||!/^\\d{4}-\\d{2}-\\d{2}$/.test(date)) return res.status(400).json({error:"Select a bank, enter a valid date and positive principal; interest cannot be negative."});
  try{
    const result=await prisma.$transaction(async tx=>{
      await ensureAccounts(tx,org(req));
      const total=money(principal+interest);
      const entry=await postJournal(tx,req,{date,description:b.description||"Loan repayment",sourceType:"LOAN_REPAYMENT",sourceId:loan.id,lines:[{code:loan.accountCode,debit:principal},{code:"5020",debit:interest},{code:bank.ledgerAccountCode||"1010",credit:total}]});
      const txn=await tx.bankTransaction.create({data:{orgId:org(req),bankAccountId:bank.id,txnDate:date,description:b.description||"Loan repayment",reference:b.reference||null,amount:-total,source:"MANUAL",journalEntryId:entry.id}});
      return {entry,transaction:txn};
    });
    res.status(201).json(result);
  }catch(e){res.status(400).json({error:e.message||"Could not record loan repayment"});}
});
router.post("/banks/:id/import-statement", async (req,res) => {
  const bank=await prisma.bankAccount.findFirst({where:{id:req.params.id,orgId:org(req)}});
  if(!bank) return res.status(404).json({error:"Bank account not found"});
  const rows=Array.isArray(req.body?.rows)?req.body.rows:[];
  if(!rows.length||rows.length>5000) return res.status(400).json({error:"Upload a CSV statement with 1 to 5,000 rows."});
  let imported=0,matched=0,skipped=0;
  for(const row of rows){
    const txnDate=String(row.date||row.txnDate||"").slice(0,10), description=String(row.description||row.narration||"").trim();
    const amount=money(row.amount);
    if(!/^\\d{4}-\\d{2}-\\d{2}$/.test(txnDate)||!description||!Number.isFinite(amount)||amount===0){skipped++;continue;}
    const duplicate=await prisma.bankTransaction.findFirst({where:{orgId:org(req),bankAccountId:bank.id,txnDate,amount,reference:row.reference?String(row.reference):null,source:"STATEMENT"}});
    if(duplicate){skipped++;continue;}
    const counterpart=await prisma.bankTransaction.findFirst({where:{orgId:org(req),bankAccountId:bank.id,txnDate,amount,source:"MANUAL",reconciled:false}});
    await prisma.bankTransaction.create({data:{orgId:org(req),bankAccountId:bank.id,txnDate,description,reference:row.reference?String(row.reference):null,amount,source:"STATEMENT",reconciled:!!counterpart,journalEntryId:null}});
    if(counterpart){await prisma.bankTransaction.update({where:{id:counterpart.id},data:{reconciled:true}});matched++;}
    imported++;
  }
  res.json({imported,matched,unmatched:imported-matched,skipped,note:"Statement rows are reconciliation evidence only; unmatched rows are not posted to the ledger automatically."});
});
router.get("/reports/trial-balance", async (req,res) => {
  const entries=await prisma.journalEntry.findMany({where:{orgId:org(req),status:"POSTED",...(req.query.to?{entryDate:{lte:String(req.query.to)}}:{})},include:{lines:{include:{account:true}}}});
  const totals={};
  for(const e of entries) for(const l of e.lines){const k=l.accountId;totals[k]??={code:l.account.code,name:l.account.name,type:l.account.type,debit:0,credit:0};totals[k].debit+=n(l.debit);totals[k].credit+=n(l.credit);}
  res.json(Object.values(totals).map(x=>({...x,balance:money(x.debit-x.credit)})));
});
router.get("/reports/balance-sheet", async (req,res) => {
  const rows=await prisma.journalLine.findMany({where:{entry:{orgId:org(req),status:"POSTED",...(req.query.to?{entryDate:{lte:String(req.query.to)}}:{})}},include:{account:true}});
  const totals={ASSET:0,LIABILITY:0,EQUITY:0,INCOME:0,EXPENSE:0};
  for(const l of rows){const t=l.account.type;if(totals[t]!==undefined) totals[t]+=n(l.debit)-n(l.credit);}
  const assets=money(totals.ASSET), liabilities=money(-totals.LIABILITY);
  const retainedEarnings=money(-totals.INCOME-totals.EXPENSE);
  const equity=money(-totals.EQUITY+retainedEarnings);
  res.json({asOf:req.query.to||null,assets,liabilities,equity,retainedEarnings,balancingDifference:money(assets-liabilities-equity),note:"Preliminary balance sheet from posted journals. Opening balances, depreciation, provisions and statutory adjustments must be entered/reviewed before reliance."});
});
router.get("/reports/gstr1", async (req,res) => {
  const from=String(req.query.from||"2000-01-01"),to=String(req.query.to||"2999-12-31");
  const invoices=await prisma.invoice.findMany({where:{orgId:org(req),published:true,issuedAt:{gte:from,lte:to}},include:{client:true}});
  res.json({period:{from,to},count:invoices.length,rows:invoices.map(i=>({invoiceNo:i.invoiceNo,date:i.issuedAt,recipient:i.client?.name,gstin:i.clientGstin||i.client?.gstin,taxableValue:i.feeAmount,cgst:i.cgst,sgst:i.sgst,igst:i.igst,total:i.totalAmount,taxType:i.taxType})),disclaimer:"GSTR-1 preparation extract only; validate place of supply, amendments, credit notes and portal schema before filing."});
});
router.get("/reports/gstr3b", async (req,res) => {
  const from=String(req.query.from||"2000-01-01"),to=String(req.query.to||"2999-12-31");
  const [sales,purchases]=await Promise.all([
    prisma.invoice.findMany({where:{orgId:org(req),published:true,issuedAt:{gte:from,lte:to}}}),
    prisma.accountingDocument.findMany({where:{orgId:org(req),docType:"PURCHASE",itcEligible:true,docDate:{gte:from,lte:to}}})
  ]);
  const sum=(xs,k)=>money(xs.reduce((a,x)=>a+n(x[k]),0));
  const outward={taxable:sum(sales,"feeAmount"),cgst:sum(sales,"cgst"),sgst:sum(sales,"sgst"),igst:sum(sales,"igst")};
  const input={taxable:sum(purchases,"taxableAmount"),cgst:sum(purchases,"cgst"),sgst:sum(purchases,"sgst"),igst:sum(purchases,"igst")};
  res.json({period:{from,to},outward,inputTaxCredit:input,netTax:{cgst:money(outward.cgst-input.cgst),sgst:money(outward.sgst-input.sgst),igst:money(outward.igst-input.igst)},disclaimer:"GSTR-3B working summary only. ITC eligibility, reverse charge, exempt supplies, adjustments and cash/credit ledger balances require review before filing."});
});
module.exports=router;
