import { useEffect, useState } from "react";
import api, { fileUrl } from "../../api/client";
import { useToast } from "../../context/ToastContext";
import { todayStr, fmtDate } from "../../utils/format";
import { Btn, Field, Input, Sel, Textarea, Modal, Avatar, Badge, ScorePill, Tag, Empty, STAGES } from "../../components/ui";
import Icon from "../../components/Icon";

const defaults = { name: "", email: "", phone: "", status: "CV Submitted", tags: "", notes: "", jobId: "", clientId: "", recruiterId: "", createdAt: todayStr(), aiScore: "", currentCtc: "", expectedCtc: "", yearsExperience: "", noticePeriod: "", noticePeriodOther: "", lastWorkingDate: "", offerDoj: "", offeredCtc: "", confirmedDoj: "", cvUpload: null };

export default function AdminCandidates() {
  const toast = useToast();
  const [candidates, setCandidates] = useState([]);
  const [clients, setClients] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [recruiters, setRecruiters] = useState([]);
  const [search, setSearch] = useState("");
  const [stageFilter, setStageFilter] = useState("All");
  const [clientFilter, setClientFilter] = useState("All");
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState({});

  const load = () => {
    api.get("/candidates").then((res) => setCandidates(res.data));
    api.get("/clients").then((res) => setClients(res.data));
    api.get("/jobs").then((res) => setJobs(res.data));
    api.get("/recruiters").then((res) => setRecruiters(res.data));
  };
  useEffect(load, []);

  const filtered = candidates.filter((c) => {
    const q = search.toLowerCase();
    const matches = !q || [c.name, c.email, c.phone, c.id].some((v) => String(v || "").toLowerCase().includes(q));
    return matches && (stageFilter === "All" || c.status === stageFilter) && (clientFilter === "All" || c.clientId === clientFilter);
  });

  const uploadCv = async (candidateId, file, quiet = false) => {
    if (!file) return;
    const fd = new FormData();
    fd.append("file", file);
    await api.post(`/candidates/${candidateId}/cv`, fd, { headers: { "Content-Type": "multipart/form-data" } });
    if (!quiet) toast("CV uploaded successfully");
  };

  const save = async () => {
    if (!form.name?.trim() || !form.email?.trim()) return toast("Candidate name and email are required", "error");
    const tags = form.tags ? String(form.tags).split(",").map((t) => t.trim()).filter(Boolean) : [];
    const { cvUpload, clientSearch, jobSearch, ...candidateData } = form;
    try {
      let saved;
      if (modal === "add") {
        const res = await api.post("/candidates", { ...candidateData, tags });
        saved = res.data;
      } else {
        const res = await api.put(`/candidates/${form.id}`, { ...candidateData, tags });
        saved = res.data;
      }
      if (cvUpload) await uploadCv(saved.id, cvUpload, true);
      toast(modal === "add" ? (cvUpload ? "Candidate added with CV" : "Candidate added") : (cvUpload ? "Candidate updated and CV uploaded" : "Candidate updated"));
      setModal(null);
      load();
    } catch (e) {
      toast(e.message || "Unable to save candidate", "error");
    }
  };

  const del = async (id) => {
    if (!confirm("Delete this candidate? This cannot be undone.")) return;
    try {
      await api.delete(`/candidates/${id}`);
      toast("Candidate deleted");
      load();
    } catch (e) {
      toast(e.message, "error");
    }
  };

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 18 }}>
        <h2 style={{ fontSize: 22, fontWeight: 800, margin: 0 }}>All Candidates</h2>
        <Btn onClick={() => { setForm({ ...defaults }); setModal("add"); }}><Icon name="plus" size={15} />Add</Btn>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "minmax(220px, 1fr) 170px 190px", gap: 10, marginBottom: 12 }}>
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name, email, phone or candidate ID…" />
        <Sel value={stageFilter} onChange={(e) => setStageFilter(e.target.value)}>
          <option>All</option>
          {STAGES.map((s) => <option key={s}>{s}</option>)}
        </Sel>
        <Sel value={clientFilter} onChange={(e) => setClientFilter(e.target.value)}>
          <option value="All">All Clients</option>
          {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Sel>
      </div>
      <p style={{ fontSize: 12, color: "#9AA3AE", margin: "0 0 12px" }}>{filtered.length} candidates</p>

      {filtered.length === 0 ? <Empty msg="No candidates match. Try clearing filters or add your first candidate." /> : (
        <div style={{ overflowX: "auto", background: "#fff", border: "1px solid #E8EDF2", borderRadius: 12 }}>
          <table style={{ width: "100%", minWidth: 900, borderCollapse: "collapse", textAlign: "left" }}>
            <thead>
              <tr style={{ background: "#F3F8FC", color: "#26384A", fontSize: 12 }}>
                {["Candidate Name & ID", "CV", "Experience", "Email & Phone", "Client", "Overall Status", "Actions"].map((h) => <th key={h} style={{ padding: "14px 12px", fontWeight: 700, whiteSpace: "nowrap" }}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {filtered.map((c) => {
                const cl = clients.find((x) => x.id === c.clientId);
                const rec = recruiters.find((r) => r.id === c.recruiterId);
                return (
                  <tr key={c.id} style={{ borderTop: "1px solid #EDF1F5", color: "#273747", fontSize: 13 }}>
                    <td style={{ padding: "14px 12px", minWidth: 190 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
                        <Avatar name={c.name} />
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 700, color: "#1672B8" }}>{c.name}</div>
                          <div style={{ color: "#8A96A3", fontSize: 11 }}>{String(c.id).slice(-10).toUpperCase()}</div>
                          {c.isDuplicate && <span style={{ color: "#DC2626", fontSize: 10, fontWeight: 700 }}>Duplicate</span>}
                        </div>
                      </div>
                    </td>
                    <td style={{ padding: "14px 12px", whiteSpace: "nowrap" }}>
                      {c.cvFile ? <a href={fileUrl(c.cvFile.id)} target="_blank" rel="noreferrer" style={{ color: "#1672B8", fontWeight: 600 }}>View / Download</a> : <span style={{ color: "#9AA3AE" }}>Not uploaded</span>}
                    </td>
                    <td style={{ padding: "14px 12px", whiteSpace: "nowrap" }}>{c.yearsExperience != null ? `${c.yearsExperience} yrs` : "—"}</td>
                    <td style={{ padding: "14px 12px", minWidth: 190 }}>
                      <div>{c.email || "—"}</div><div style={{ color: "#7B8794", marginTop: 3 }}>{c.phone || "—"}</div>
                    </td>
                    <td style={{ padding: "14px 12px" }}>{cl?.name || "—"}</td>
                    <td style={{ padding: "14px 12px", whiteSpace: "nowrap" }}>
                      <Badge text={c.status} />
                      {c.aiScore != null && <div style={{ marginTop: 5 }}><ScorePill score={c.aiScore} /></div>}
                    </td>
                    <td style={{ padding: "14px 12px", whiteSpace: "nowrap" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        {c.cvFile ? <a href={fileUrl(c.cvFile.id)} download={c.cvFile.filename} title="Download CV" style={{ color: "#356A8A" }}><Icon name="download" size={16} /></a> : <label title="Upload CV" style={{ color: "#356A8A", cursor: "pointer" }}><Icon name="upload" size={16} /><input type="file" accept=".pdf,.doc,.docx" hidden onChange={(e) => { if (e.target.files?.[0]) uploadCv(c.id, e.target.files[0]).then(load).catch((err) => toast(err.message, "error")); e.target.value = ""; }} /></label>}
                        <button title="Edit candidate" onClick={() => { setForm({ ...c, tags: (c.tags || []).join(","), aiScore: c.aiScore ?? "", cvUpload: null }); setModal("edit"); }} style={{ border: 0, background: "none", cursor: "pointer", color: "#356A8A" }}><Icon name="edit" size={16} /></button>
                        <button title="Delete candidate" onClick={() => del(c.id)} style={{ border: 0, background: "none", cursor: "pointer", color: "#DC5555" }}><Icon name="trash" size={16} /></button>
                      </div>
                      {rec && <div style={{ color: "#8A96A3", fontSize: 10, marginTop: 4 }}>Recruiter: {rec.name}</div>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {modal && (
        <Modal title={modal === "add" ? "Add Candidate" : "Edit Candidate"} onClose={() => setModal(null)} width={680}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <Field label="Full Name"><Input value={form.name || ""} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label="Email"><Input type="email" value={form.email || ""} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
            <Field label="Phone"><Input value={form.phone || ""} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
            <Field label="Years of Experience"><Input type="number" min="0" step="0.1" value={form.yearsExperience ?? ""} onChange={(e) => setForm({ ...form, yearsExperience: e.target.value })} /></Field>
          </div>

          <Field label={form.cvUpload ? "Selected CV" : (form.cvFile ? `Current CV: ${form.cvFile.filename}` : "Upload CV (PDF or Word)")}>
            <Input type="file" accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={(e) => setForm({ ...form, cvUpload: e.target.files?.[0] || null })} />
            <div style={{ color: "#8A96A3", fontSize: 11, marginTop: 4 }}>You can add the candidate and CV together. Maximum file size: 8 MB.</div>
          </Field>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}>
            <Field label="Overall Status">
              <Sel value={form.status || "CV Submitted"} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                {STAGES.map((s) => <option key={s}>{s}</option>)}
              </Sel>
            </Field>
            <Field label="Client (optional)">
              <Sel value={form.clientId || ""} onChange={(e) => setForm({ ...form, clientId: e.target.value, jobId: "" })}>
                <option value="">Not linked</option>
                {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Sel>
            </Field>
            <Field label="Recruiter">
              <Sel value={form.recruiterId || ""} onChange={(e) => setForm({ ...form, recruiterId: e.target.value })}>
                <option value="">Unassigned</option>
                {recruiters.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </Sel>
            </Field>
          </div>
          {form.clientId && <Field label="Linked Job (needed for Offer / Placement billing)">
            <Sel value={form.jobId || ""} onChange={(e) => setForm({ ...form, jobId: e.target.value })}>
              <option value="">Select job</option>
              {jobs.filter((j) => j.clientId === form.clientId).map((j) => <option key={j.id} value={j.id}>{j.title}</option>)}
            </Sel>
          </Field>}

          <Field label="Skills (comma separated)"><Input value={form.tags || ""} onChange={(e) => setForm({ ...form, tags: e.target.value })} /></Field>
          <div style={{ borderTop: "1px solid #eee", marginTop: 14, paddingTop: 14 }}>
            <strong style={{ fontSize: 13 }}>Compensation & Notice Period</strong>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginTop: 10 }}>
              <Field label="Current CTC (₹)"><Input type="number" value={form.currentCtc ?? ""} onChange={(e) => setForm({ ...form, currentCtc: e.target.value })} /></Field>
              <Field label="Expected CTC (₹)"><Input type="number" value={form.expectedCtc ?? ""} onChange={(e) => setForm({ ...form, expectedCtc: e.target.value })} /></Field>
              <Field label="Notice Period">
                <Sel value={form.noticePeriod || ""} onChange={(e) => setForm({ ...form, noticePeriod: e.target.value })}>
                  <option value="">Select…</option>
                  {["Immediate joiner","7 days","15 days","30 days","45 days","60 days","90 days","Service notice","Other"].map(v => <option key={v}>{v}</option>)}
                </Sel>
              </Field>
              {form.noticePeriod === "Service notice" && <Field label="Last Working Date"><Input type="date" value={form.lastWorkingDate || ""} onChange={(e) => setForm({ ...form, lastWorkingDate: e.target.value })} /></Field>}
              {form.noticePeriod === "Other" && <Field label="Specify notice period"><Input value={form.noticePeriodOther || ""} onChange={(e) => setForm({ ...form, noticePeriodOther: e.target.value })} /></Field>}
            </div>
          </div>
          {(form.status === "Offer" || form.status === "Placed") && <div style={{ borderTop: "1px solid #eee", marginTop: 14, paddingTop: 14 }}>
            <strong style={{ fontSize: 13 }}>{form.status === "Offer" ? "Offer Details" : "Placement Details"}</strong>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginTop: 10 }}>
              <Field label={form.status === "Offer" ? "Expected DOJ" : "Confirmed DOJ"}><Input type="date" value={form.status === "Offer" ? (form.offerDoj || "") : (form.confirmedDoj || "")} onChange={(e) => setForm({ ...form, [form.status === "Offer" ? "offerDoj" : "confirmedDoj"]: e.target.value })} /></Field>
              <Field label="Offered CTC (₹)"><Input type="number" value={form.offeredCtc ?? ""} onChange={(e) => setForm({ ...form, offeredCtc: e.target.value })} /></Field>
            </div>
          </div>}
          <Field label="Notes"><Textarea value={form.notes || ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
            <Btn variant="secondary" onClick={() => setModal(null)}>Cancel</Btn>
            <Btn onClick={save}>{modal === "add" ? "Add Candidate" : "Save Changes"}</Btn>
          </div>
        </Modal>
      )}
    </div>
  );
}
