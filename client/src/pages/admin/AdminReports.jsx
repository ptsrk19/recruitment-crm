import { useEffect, useState } from "react";
import api from "../../api/client";
import { useToast } from "../../context/ToastContext";
import { Btn, Empty } from "../../components/ui";
import { exportToCSV, todayStr } from "../../utils/format";

const label = (s) => s.replace(/([A-Z])/g," $1").replace(/^./,c=>c.toUpperCase());

export default function AdminReports() {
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
  const loadTemplates = () => api.get("/reports/templates").then(r=>setTemplates(r.data)).catch(e=>toast(e.message,"error"));
  useEffect(()=>{api.get("/reports/fields").then(r=>{setCatalog(r.data);if(!r.data.candidates) setKind(Object.keys(r.data)[0]||"candidates");}).catch(e=>toast(e.message,"error"));loadTemplates();},[]);
  const toggle = f => setFields(old=>old.includes(f)?old.filter(x=>x!==f):[...old,f]);
  const move = (from,to) => setFields(old=>{const next=[...old];const [item]=next.splice(from,1);next.splice(to,0,item);return next;});
  const run = async () => {
    if(!fields.length) return toast("Select at least one field","error");
    setBusy(true);
    try {const r=await api.post("/reports/custom",{kind,fields,filters:{status}});exportToCSV(r.data,"custom_"+kind+"_"+todayStr());toast("Report downloaded");}
    catch(e){toast(e.message,"error");}finally{setBusy(false);}
  };
  const save = async () => {
    if(!templateName.trim()||!fields.length) return toast("Enter a template name and select fields","error");
    try {
      const payload={name:templateName,kind,fields,filters:{status}};
      const r=selectedTemplate?await api.put("/reports/templates/"+selectedTemplate,payload):await api.post("/reports/templates",payload);
      setSelectedTemplate(r.data.id);setTemplateName(r.data.name);await loadTemplates();toast("Template saved");
    } catch(e){toast(e.message,"error");}
  };
  const load = id => {const t=templates.find(x=>x.id===id);if(!t)return;setSelectedTemplate(id);setTemplateName(t.name);setKind(t.kind);setFields(t.fields||[]);setStatus(t.filters?.status||"");};
  const duplicate = async () => {if(!selectedTemplate)return;try{const r=await api.post("/reports/templates",{name:templateName+" (copy)",kind,fields,filters:{status}});await loadTemplates();setSelectedTemplate(r.data.id);setTemplateName(r.data.name);toast("Template duplicated");}catch(e){toast(e.message,"error");}};
  const remove = async () => {if(!selectedTemplate)return;try{await api.delete("/reports/templates/"+selectedTemplate);setTemplates(old=>old.filter(t=>t.id!==selectedTemplate));setSelectedTemplate("");setTemplateName("");toast("Template deleted");}catch(e){toast(e.message,"error");}};
  return <div style={{background:"#fff",border:"1px solid #eee",borderRadius:12,padding:18,marginTop:20}}>
    <h3 style={{margin:"0 0 8px",fontSize:16}}>Custom Report Builder</h3>
    <p style={{fontSize:12,color:"#777"}}>Choose any available business fields. Drag selected columns to set their CSV order. Templates are saved to your account.</p>
    <div style={{display:"flex",gap:8,flexWrap:"wrap",alignItems:"center",marginBottom:14}}>
      <select value={selectedTemplate} onChange={e=>load(e.target.value)} style={{padding:9,border:"1px solid #ddd",borderRadius:7,minWidth:200}}>
        <option value="">Load saved template…</option>{templates.map(t=><option key={t.id} value={t.id}>{t.name} ({label(t.kind)})</option>)}
      </select>
      <input value={templateName} onChange={e=>setTemplateName(e.target.value)} placeholder="Template name" style={{padding:9,border:"1px solid #ddd",borderRadius:7}}/>
      <Btn small onClick={save}>Save template</Btn><Btn small variant="secondary" onClick={duplicate} disabled={!selectedTemplate}>Duplicate</Btn><Btn small variant="secondary" onClick={remove} disabled={!selectedTemplate}>Delete</Btn>
    </div>
    <label style={{display:"block",fontSize:12,marginBottom:6}}>Report type</label>
    <select value={kind} onChange={e=>{setKind(e.target.value);setFields([]);setSelectedTemplate("");setTemplateName("");setStatus("");}} style={{padding:9,border:"1px solid #ddd",borderRadius:7,minWidth:220}}>
      {Object.keys(catalog).map(k=><option key={k} value={k}>{label(k)}</option>)}
    </select>
    {(kind==="candidates"||kind==="jobs")&&<div style={{marginTop:12}}><label style={{fontSize:12}}>Filter by status</label><select value={status} onChange={e=>setStatus(e.target.value)} style={{display:"block",padding:8,border:"1px solid #ddd",borderRadius:7}}><option value="">All statuses</option>{(kind==="candidates"?["CV Submitted","Screening","Interview","Offer","Placed","Rejected","Withdrawn"]:["Open","On Hold","Closed"]).map(s=><option key={s}>{s}</option>)}</select></div>}
    <div style={{marginTop:16}}><strong style={{fontSize:13}}>Available fields ({options.length})</strong><div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(190px,1fr))",gap:8,margin:"10px 0 18px"}}>
      {options.map(f=><label key={f} style={{fontSize:12,display:"flex",gap:7,alignItems:"center"}}><input type="checkbox" checked={fields.includes(f)} onChange={()=>toggle(f)}/>{label(f)}</label>)}
    </div></div>
    <div style={{borderTop:"1px solid #eee",paddingTop:12,marginBottom:14}}>
      <strong style={{fontSize:13}}>Selected columns — drag to rearrange ({fields.length})</strong>
      {fields.length===0?<p style={{fontSize:12,color:"#888"}}>Select fields above. They will appear in this order in your CSV.</p>:<div style={{display:"flex",flexWrap:"wrap",gap:8,marginTop:10}}>
        {fields.map((f,i)=><div key={f} draggable onDragStart={e=>e.dataTransfer.setData("text/plain",String(i))} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();const from=Number(e.dataTransfer.getData("text/plain"));if(Number.isInteger(from))move(from,i);}} style={{display:"flex",gap:8,alignItems:"center",padding:"7px 10px",border:"1px solid #ddd",borderRadius:8,background:"#fafafa",fontSize:12,cursor:"grab"}}><span style={{color:"#999"}}>☷ {i+1}</span>{label(f)}<button onClick={()=>toggle(f)} aria-label={"Remove "+f} style={{border:0,background:"transparent",cursor:"pointer"}}>×</button></div>)}
      </div>}
    </div>
    <Btn onClick={run} disabled={busy||!fields.length}>{busy?"Preparing…":"Generate & Download CSV"}</Btn>
    {options.length===0&&<Empty msg="Loading report fields…"/>}
  </div>;
}
