import { useEffect, useState } from "react";
import { NavLink, Route, Routes } from "react-router-dom";
import api, { fileUrl } from "../../api/client";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { todayStr, fmtDate, exportToCSV } from "../../utils/format";
import { Btn, Field, Input, Sel, Modal, Avatar, Badge, ScorePill, Stat, Empty, STAGES } from "../../components/ui";
import Icon from "../../components/Icon";

const NAV = [
  { to: "", label: "Dashboard", icon: "dashboard" },
  { to: "openings", label: "Open Positions", icon: "jobs" },
  { to: "submissions", label: "My Submissions", icon: "candidates" },
  { to: "interviews", label: "Interviews", icon: "calendar" },
  { to: "reports", label: "Reports", icon: "download" },
  { to: "payslips", label: "My Salary Slips", icon: "invoices" },
];

export default function RecruiterPortal() {
  const { user, logout } = useAuth();
  const [navOpen, setNavOpen] = useState(false);

  const SidebarContent = () => (
    <>
      <div style={{ padding: "20px 16px 12px" }}>
        <p style={{ margin: 0, color: "#fff", fontWeight: 800, fontSize: 13 }}>Recruiter Portal</p>
        <p style={{ margin: 0, fontSize: 12, color: "#C1CCD8" }}>Hi, {user?.name}</p>
      </div>
      <nav style={{ flex: 1, padding: "4px 10px" }}>
        {NAV.map((item) => (
          <NavLink key={item.to} to={item.to} end={item.to === ""} onClick={() => setNavOpen(false)} style={({ isActive }) => ({ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", borderRadius: 8, marginBottom: 2, textDecoration: "none", background: isActive ? "#356A8A" : "transparent", color: isActive ? "#fff" : "#C1CCD8", fontSize: 14, fontWeight: isActive ? 600 : 400 })}>
            <Icon name={item.icon} size={17} />{item.label}
          </NavLink>
        ))}
      </nav>
      <div style={{ padding: "12px 20px 20px", borderTop: "1px solid #2B3D50" }}>
        <button onClick={logout} style={{ display: "flex", alignItems: "center", gap: 8, background: "none", border: "none", color: "#C1CCD8", cursor: "pointer", fontSize: 13, padding: 0 }}>
          <Icon name="logout" size={16} />Sign out
        </button>
      </div>
    </>
  );

  return (
    <div style={{ display: "flex", minHeight: "100vh", background: "#F5F7FA", fontFamily: "system-ui,sans-serif" }}>
      <aside style={{ width: 220, background: "#172536", flexShrink: 0, position: "sticky", top: 0, height: "100vh", display: "flex", flexDirection: "column" }} className="desktop-sidebar">
        <SidebarContent />
      </aside>
      <div style={{ display: "none" }} className="mobile-topbar">
        <div style={{ position: "fixed", top: 0, left: 0, right: 0, background: "#172536", zIndex: 200, display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 16px", height: 56 }}>
          <span style={{ color: "#fff", fontWeight: 800, fontSize: 14 }}>Recruiter Portal</span>
          <button onClick={() => setNavOpen(!navOpen)} style={{ background: "none", border: "none", color: "#fff", cursor: "pointer", fontSize: 20 }}>☰</button>
        </div>
        {navOpen && (
          <div style={{ position: "fixed", inset: 0, zIndex: 199 }} onClick={() => setNavOpen(false)}>
            <div style={{ position: "absolute", top: 56, left: 0, bottom: 0, width: 220, background: "#172536", display: "flex", flexDirection: "column" }} onClick={(e) => e.stopPropagation()}>
              <SidebarContent />
            </div>
          </div>
        )}
      </div>
      <main style={{ flex: 1, overflowY: "auto", padding: "24px 16px" }} className="main-content">
        <Routes>
          <Route index element={<RecruiterDashboard />} />
          <Route path="openings" element={<RecruiterOpenings />} />
          <Route path="submissions" element={<RecruiterSubmissions />} />
          <Route path="interviews" element={<RecruiterInterviews />} />
          <Route path="reports" element={<RecruiterReports />} />
          <Route path="payslips" element={<RecruiterPayslips />} />
        </Routes>
      </main>
    </div>
  );
}

function RecruiterDashboard() {
  const [d, setD] = useState(null);
  useEffect(() => {
    api.get("/dashboard").then((res) => setD(res.data));
  }, []);
  if (!d) return <p style={{ color: "#888" }}>Loading…</p>;
  return (
    <div>
      <h2 style={{ fontSize: 24, fontWeight: 800, margin: "0 0 22px" }}>Dashboard</h2>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(140px,1fr))", gap: 10, marginBottom: 20 }}>
        <Stat label="My Submissions" value={d.totalCandidates} color="#356A8A" />
        <Stat label="Placed" value={d.placedCandidates} color="#059669" />
        <Stat label="Today" value={d.todayCandidates} color="#8B5CF6" sub={d.today} />
        <Stat label="Interviews Today" value={d.interviewsToday} color="#6366F1" />
      </div>
      <div style={{ background: "#fff", border: "1.5px solid #E2E7ED", borderRadius: 12, padding: 20, maxWidth: 420 }}>
        <h3 style={{ fontSize: 15, fontWeight: 700, margin: "0 0 14px" }}>My Pipeline</h3>
        {d.pipeline.map(({ stage, count }) => (
          <div key={stage} style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
            <span style={{ fontSize: 12, minWidth: 110, color: "#555" }}>{stage}</span>
            <div style={{ flex: 1, background: "#F5F5F5", borderRadius: 99, height: 8 }}>
              <div style={{ width: `${Math.min(count * 22, 100)}%`, height: 8, borderRadius: 99, background: "#356A8A" }} />
            </div>
            <span style={{ fontSize: 13, fontWeight: 700 }}>{count}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function RecruiterOpenings() {
  const toast = useToast();
  const [jobs, setJobs] = useState([]);
  const [clients, setClients] = useState([]);
  const [submitModal, setSubmitModal] = useState(null);
  const [form, setForm] = useState({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  const load = () => {
    api.get("/jobs").then((res) => setJobs(res.data.filter((j) => j.status === "Open")));
    api.get("/clients").then((res) => setClients(res.data));
  };
  useEffect(load, []);

  const submit = async () => {
    if (isSubmitting || !submitModal) return;
    if (!form.name?.trim() || !form.email?.trim()) return toast("Candidate name and email are required", "error");
    setIsSubmitting(true);
    try {
      const tags = form.tags ? form.tags.split(",").map((t) => t.trim()).filter(Boolean) : [];
      await api.post("/candidates", { ...form, name: form.name.trim(), email: form.email.trim(), tags, jobId: submitModal.id, clientId: submitModal.clientId });
      toast("Candidate submitted");
      setSubmitModal(null);
      setForm({});
    } catch (e) {
      toast(e.message || "Candidate could not be submitted. Please try again.", "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div>
      <h2 style={{ fontSize: 22, fontWeight: 800, margin: "0 0 18px" }}>Open Positions</h2>
      {jobs.length === 0 ? (
        <Empty msg="No open positions assigned to you yet." />
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {jobs.map((j) => {
            const cl = clients.find((c) => c.id === j.clientId);
            return (
              <div key={j.id} style={{ background: "#fff", border: "1.5px solid #E2E7ED", borderRadius: 12, padding: "16px 20px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div>
                  <p style={{ margin: "0 0 4px", fontWeight: 700 }}>{j.title}</p>
                  <p style={{ margin: 0, fontSize: 13, color: "#666" }}>{cl?.name} · {j.location} · {j.skills}</p>
                  {j.jdFile && <a href={fileUrl(j.jdFile.id)} target="_blank" rel="noreferrer" style={{fontSize:12,color:"#356A8A",display:"inline-block",marginTop:6}}>View / Download JD: {j.jdFile.filename}</a>}
                </div>
                <Btn small onClick={() => { setForm({ name: "", email: "", phone: "", role: j.title, tags: "" }); setSubmitModal(j); }}>Submit Candidate</Btn>
              </div>
            );
          })}
        </div>
      )}

      {submitModal && (
        <Modal title={`Submit Candidate — ${submitModal.title}`} onClose={() => setSubmitModal(null)}>
          <Field label="Full Name"><Input value={form.name || ""} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="Email"><Input value={form.email || ""} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
          <Field label="Phone"><Input value={form.phone || ""} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
          <Field label="Years of Experience (e.g. 5.6)"><Input type="number" min="0" step="0.1" value={form.yearsExperience || ""} onChange={(e) => setForm({ ...form, yearsExperience: e.target.value })} /></Field>
          <Field label="Skills (comma separated)"><Input value={form.tags || ""} onChange={(e) => setForm({ ...form, tags: e.target.value })} /></Field>
          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
            <Btn variant="secondary" onClick={() => setSubmitModal(null)}>Cancel</Btn>
            <Btn disabled={isSubmitting} onClick={submit}>{isSubmitting ? "Submitting…" : "Submit"}</Btn>
          </div>
        </Modal>
      )}
    </div>
  );
}

function RecruiterSubmissions() {
  const toast = useToast();
  const [candidates, setCandidates] = useState([]);
  const load = () => api.get("/candidates").then((res) => setCandidates(res.data));
  useEffect(load, []);

  const uploadCv = async (id, file) => {
    const fd = new FormData();
    fd.append("file", file);
    try {
      await api.post(`/candidates/${id}/cv`, fd, { headers: { "Content-Type": "multipart/form-data" } });
      toast("CV uploaded");
      load();
    } catch (e) {
      toast(e.message, "error");
    }
  };

  return (
    <div>
      <h2 style={{ fontSize: 22, fontWeight: 800, margin: "0 0 18px" }}>My Submissions</h2>
      {candidates.length === 0 ? (
        <Empty msg="You haven't submitted any candidates yet." />
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {candidates.map((c) => (
            <div key={c.id} style={{ background: "#fff", border: "1.5px solid #E2E7ED", borderRadius: 12, padding: "14px 18px", display: "flex", alignItems: "center", gap: 12 }}>
              <Avatar name={c.name} />
              <div style={{ flex: 1 }}>
                <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 4 }}>
                  <span style={{ fontWeight: 700 }}>{c.name}</span>
                  <Badge text={c.status} />
                </div>
                <p style={{ margin: 0, fontSize: 13, color: "#666" }}>{c.role}</p>
                {c.cvFile && <div style={{ display: "flex", gap: 10, marginTop: 5 }}><a href={fileUrl(c.cvFile.id)} target="_blank" rel="noreferrer" style={{ fontSize: 11, color: "#3B82F6" }}>Preview CV</a><a href={fileUrl(c.cvFile.id)} download={c.cvFile.filename} style={{ fontSize: 11, color: "#3B82F6" }}>Download CV</a></div>}
                {!c.cvFile && (
                  <label style={{ fontSize: 11, color: "#6366F1", cursor: "pointer" }}>
                    + Upload CV
                    <input type="file" accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" style={{ display: "none" }} onChange={(e) => e.target.files[0] && uploadCv(c.id, e.target.files[0])} />
                  </label>
                )}
              </div>
              {c.screeningScore != null && <span title={`Matched: ${(c.screeningDetails?.matched||[]).join(", ")} | Missing: ${(c.screeningDetails?.missing||[]).join(", ")}`} style={{fontSize:11,color:"#356A8A",background:"#EAF1F6",padding:"3px 8px",borderRadius:6}}>JD match {c.screeningScore}%</span>}
              {c.cvFile && c.jobId && <Btn small variant="secondary" onClick={async()=>{try{await api.post(`/candidates/${c.id}/screen`);toast("CV screening completed");load();}catch(e){toast(e.message,"error");}}}>Screen CV</Btn>}
              <ScorePill score={c.aiScore} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function RecruiterInterviews() {
  const [interviews, setInterviews] = useState([]);
  const [candidates, setCandidates] = useState([]);
  useEffect(() => {
    api.get("/interviews").then((res) => setInterviews(res.data));
    api.get("/candidates").then((res) => setCandidates(res.data));
  }, []);
  return (
    <div>
      <h2 style={{ fontSize: 22, fontWeight: 800, margin: "0 0 18px" }}>Interviews</h2>
      {interviews.length === 0 ? (
        <Empty msg="No interviews scheduled for your candidates." />
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {interviews.map((iv) => {
            const cand = candidates.find((c) => c.id === iv.candidateId);
            return (
              <div key={iv.id} style={{ background: "#fff", border: "1.5px solid #E2E7ED", borderRadius: 12, padding: "14px 18px" }}>
                <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 4 }}>
                  <span style={{ fontWeight: 700 }}>{cand?.name}</span>
                  <Badge text={iv.status} />
                </div>
                <p style={{ margin: 0, fontSize: 13, color: "#666" }}>{new Date(iv.scheduledAt).toLocaleString("en-IN")} · {iv.mode}</p>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function RecruiterReports() {
  const toast = useToast();
  const [catalog,setCatalog] = useState({});
  const [kind,setKind] = useState("candidates");
  const [fields,setFields] = useState([]);
  const [status,setStatus] = useState("");
  const [templates,setTemplates] = useState([]);
  const [templateName,setTemplateName] = useState("");
  const [selectedTemplate,setSelectedTemplate] = useState("");
  const [busy,setBusy] = useState(false);
  const options = catalog[kind] || [];
  const label = s => s.replace(/([A-Z])/g," $1").replace(/^./,x=>x.toUpperCase());
  const loadTemplates = () => api.get("/reports/templates").then(r=>setTemplates(r.data)).catch(e=>toast(e.message,"error"));
  useEffect(()=>{api.get("/reports/fields").then(r=>{setCatalog(r.data);if(!r.data.candidates)setKind(Object.keys(r.data)[0]||"candidates");}).catch(e=>toast(e.message,"error"));loadTemplates();},[]);
  const toggle = f => setFields(old=>old.includes(f)?old.filter(x=>x!==f):[...old,f]);
  const move = (from,to) => setFields(old=>{const next=[...old];const [item]=next.splice(from,1);next.splice(to,0,item);return next;});
  const runCustom = async () => {if(!fields.length)return toast("Select at least one field","error");setBusy(true);try{const r=await api.post("/reports/custom",{kind,fields,filters:{status}});exportToCSV(r.data,"custom_"+kind+"_"+todayStr());toast("Report downloaded");}catch(e){toast(e.message,"error");}finally{setBusy(false);}};
  const save = async () => {if(!templateName.trim()||!fields.length)return toast("Enter a template name and select fields","error");try{const p={name:templateName,kind,fields,filters:{status}};const r=selectedTemplate?await api.put("/reports/templates/"+selectedTemplate,p):await api.post("/reports/templates",p);setSelectedTemplate(r.data.id);setTemplateName(r.data.name);await loadTemplates();toast("Template saved");}catch(e){toast(e.message,"error");}};
  const load = id => {const t=templates.find(x=>x.id===id);if(!t)return;setSelectedTemplate(id);setTemplateName(t.name);setKind(t.kind);setFields(t.fields||[]);setStatus(t.filters?.status||"");};
  const duplicate = async () => {if(!selectedTemplate)return;try{const r=await api.post("/reports/templates",{name:templateName+" (copy)",kind,fields,filters:{status}});await loadTemplates();setSelectedTemplate(r.data.id);setTemplateName(r.data.name);toast("Template duplicated");}catch(e){toast(e.message,"error");}};
  const remove = async () => {if(!selectedTemplate)return;try{await api.delete("/reports/templates/"+selectedTemplate);setTemplates(old=>old.filter(t=>t.id!==selectedTemplate));setSelectedTemplate("");setTemplateName("");toast("Template deleted");}catch(e){toast(e.message,"error");}};
  const download = async id => {try{const res=await api.get("/reports/"+id);exportToCSV(res.data,"report_"+id+"_"+todayStr());}catch(e){toast(e.message,"error");}};
  return (
    <div>
      <h2 style={{fontSize:22,fontWeight:800,margin:"0 0 18px"}}>Reports</h2>
      <div style={{display:"flex",gap:12,flexWrap:"wrap"}}>
        {[{id:"candidates",label:"My Submissions"},{id:"pipeline",label:"My Pipeline"}].map(r=><div key={r.id} style={{background:"#fff",border:"1.5px solid #E2E7ED",borderRadius:12,padding:16,width:240}}><p style={{margin:"0 0 10px",fontWeight:700,fontSize:13}}>{r.label}</p><Btn small variant="secondary" onClick={()=>download(r.id)}><Icon name="download" size={13}/>Download CSV</Btn></div>)}
      </div>
      <div style={{background:"#fff",border:"1px solid #E2E7ED",borderRadius:12,padding:16,marginTop:18}}>
        <h3 style={{fontSize:15,margin:"0 0 8px"}}>Custom Report Builder</h3>
        <p style={{fontSize:12,color:"#777"}}>Choose fields from your own candidates or assigned jobs. Admin-only client billing and financial records are not available. Drag selected columns to set CSV order.</p>
        <div style={{display:"flex",gap:8,flexWrap:"wrap",marginBottom:12}}>
          <select value={selectedTemplate} onChange={e=>load(e.target.value)} style={{padding:8}}><option value="">Load saved template…</option>{templates.map(t=><option key={t.id} value={t.id}>{t.name} ({label(t.kind)})</option>)}</select>
          <input value={templateName} onChange={e=>setTemplateName(e.target.value)} placeholder="Template name" style={{padding:8,minWidth:140}}/>
          <Btn small onClick={save}>Save template</Btn><Btn small variant="secondary" onClick={duplicate} disabled={!selectedTemplate}>Duplicate</Btn><Btn small variant="secondary" onClick={remove} disabled={!selectedTemplate}>Delete</Btn>
        </div>
        <label style={{fontSize:12}}>Report type </label><select value={kind} onChange={e=>{setKind(e.target.value);setFields([]);setSelectedTemplate("");setTemplateName("");setStatus("");}} style={{padding:8,marginLeft:8}}>{Object.keys(catalog).map(k=><option key={k} value={k}>{label(k)}</option>)}</select>
        <div style={{marginTop:12}}><label style={{fontSize:12}}>Status </label><select value={status} onChange={e=>setStatus(e.target.value)} style={{padding:8,marginLeft:8}}><option value="">All statuses</option>{(kind==="candidates"?["CV Submitted","Screening","Interview","Offer","Placed","Rejected","Withdrawn"]:["Open","On Hold","Closed"]).map(x=><option key={x}>{x}</option>)}</select></div>
        <strong style={{fontSize:13,display:"block",marginTop:14}}>Available fields ({options.length})</strong>
        <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(170px,1fr))",gap:8,margin:"10px 0 16px"}}>{options.map(f=><label key={f} style={{fontSize:12,display:"flex",gap:6,alignItems:"center"}}><input type="checkbox" checked={fields.includes(f)} onChange={()=>toggle(f)}/>{label(f)}</label>)}</div>
        <div style={{borderTop:"1px solid #eee",paddingTop:12,marginBottom:14}}><strong style={{fontSize:13}}>Selected columns — drag to rearrange ({fields.length})</strong>
          <div style={{display:"flex",flexWrap:"wrap",gap:8,marginTop:10}}>{fields.map((f,i)=><div key={f} draggable onDragStart={e=>e.dataTransfer.setData("text/plain",String(i))} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();const from=Number(e.dataTransfer.getData("text/plain"));if(Number.isInteger(from))move(from,i);}} style={{display:"flex",gap:7,alignItems:"center",padding:"7px 9px",border:"1px solid #ddd",borderRadius:8,fontSize:12,cursor:"grab"}}>☷ {i+1}. {label(f)}<button onClick={()=>toggle(f)} style={{border:0,background:"transparent",cursor:"pointer"}}>×</button></div>)}</div>
        </div>
        <Btn small onClick={runCustom} disabled={busy||!fields.length}>{busy?"Preparing…":"Generate & Download CSV"}</Btn>
      </div>
    </div>
  );
}

function RecruiterPayslips(){
  const [slips,setSlips]=useState([]);
  const [selected,setSelected]=useState(null);
  const [error,setError]=useState("");
  useEffect(()=>{api.get("/accounting/my-payslips").then(r=>setSlips(r.data)).catch(e=>setError(e.message||"Unable to load salary slips"));},[]);
  const print=()=>window.print();
  return <div><h2 style={{fontSize:22,fontWeight:800,margin:"0 0 16px"}}>My Salary Slips</h2>{error&&<p style={{color:"#B42318"}}>{error}</p>}
    {!selected?<div style={{display:"flex",flexDirection:"column",gap:8}}>{slips.map(s=><div key={s.id} style={{background:"#fff",border:"1px solid #E2E7ED",borderRadius:10,padding:16,display:"flex",justifyContent:"space-between",alignItems:"center"}}><div><strong>{s.month}</strong><p style={{margin:"4px 0 0",fontSize:12,color:"#687786"}}>Net pay: ₹{Number(s.netPay).toLocaleString("en-IN")} · Paid {s.paidDate||""}</p></div><Btn small onClick={()=>setSelected(s)}>View / Print</Btn></div>)}{!slips.length&&<p style={{color:"#687786"}}>No paid salary slips are available yet.</p>}</div>:<div id="salary-slip" style={{background:"#fff",border:"1px solid #D9E0E7",borderRadius:10,padding:24,maxWidth:680}}><div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><h2>Salary Slip</h2><Btn small variant="secondary" onClick={()=>setSelected(null)}>Back</Btn></div><p>Salary month: <strong>{selected.month}</strong></p><hr/><p>Basic salary: ₹{Number(selected.basic).toLocaleString("en-IN")}</p><p>Allowances: ₹{Number(selected.allowances).toLocaleString("en-IN")}</p><p>Deductions: ₹{Number(selected.deductions).toLocaleString("en-IN")}</p><hr/><h3>Net pay: ₹{Number(selected.netPay).toLocaleString("en-IN")}</h3><p>Payment date: {selected.paidDate||"—"}</p><Btn onClick={print}>Print / Save as PDF</Btn><style>{'@media print { body * { visibility:hidden } #salary-slip, #salary-slip * { visibility:visible } #salary-slip { position:absolute;left:0;top:0;width:100%;border:0 } }'}</style></div>}
  </div>;
}
