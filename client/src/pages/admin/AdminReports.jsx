import { useEffect, useState } from "react";
import api from "../../api/client";
import { useToast } from "../../context/ToastContext";
import { Btn, Empty } from "../../components/ui";
import { exportToCSV, todayStr } from "../../utils/format";

export default function AdminReports() {
  const toast = useToast();
  const [catalog, setCatalog] = useState({});
  const [kind, setKind] = useState("candidates");
  const [fields, setFields] = useState([]);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.get("/reports/fields").then(r => setCatalog(r.data)).catch(e => toast(e.message,"error")); }, []);
  const options = catalog[kind] || [];
  const toggle = (field) => setFields(old => old.includes(field) ? old.filter(x=>x!==field) : [...old,field]);
  const run = async () => {
    if (!fields.length) return toast("Select at least one field","error");
    setBusy(true);
    try {
      const r = await api.post("/reports/custom",{kind,fields,filters:{status}});
      exportToCSV(r.data, "custom_"+kind+"_"+todayStr());
      toast("Report downloaded");
    } catch(e) { toast(e.message,"error"); } finally { setBusy(false); }
  };
  return <div style={{background:"#fff",border:"1px solid #eee",borderRadius:12,padding:18,marginTop:20}}>
    <h3 style={{margin:"0 0 12px",fontSize:16}}>Custom Report Builder</h3>
    <p style={{fontSize:12,color:"#777"}}>Choose a report type and the fields you want. Available fields are controlled by your access permissions.</p>
    <label style={{display:"block",fontSize:12,marginBottom:6}}>Report type</label>
    <select value={kind} onChange={e=>{setKind(e.target.value);setFields([]);}} style={{padding:9,border:"1px solid #ddd",borderRadius:7,minWidth:200}}>
      {Object.keys(catalog).map(k=><option key={k} value={k}>{k[0].toUpperCase()+k.slice(1)}</option>)}
    </select>
    {kind==="candidates" && <div style={{marginTop:12}}><label style={{fontSize:12}}>Filter by candidate status</label><select value={status} onChange={e=>setStatus(e.target.value)} style={{display:"block",padding:8,border:"1px solid #ddd",borderRadius:7}}><option value="">All statuses</option>{["CV Submitted","Screening","Interview","Offer","Placed","Rejected","Withdrawn"].map(s=><option key={s}>{s}</option>)}</select></div>}
    <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(170px,1fr))",gap:8,margin:"14px 0"}}>
      {options.map(f=><label key={f} style={{fontSize:12,display:"flex",gap:7,alignItems:"center"}}><input type="checkbox" checked={fields.includes(f)} onChange={()=>toggle(f)}/>{f}</label>)}
    </div>
    {options.length===0 && <Empty msg="Loading report fields…" />}
    <Btn onClick={run} disabled={busy || !fields.length}>{busy?"Preparing…":"Generate & Download CSV"}</Btn>
  </div>;
}
