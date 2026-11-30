const mammoth = require("mammoth");
const pdfParse = require("pdf-parse");

async function extractDocumentText(buffer, ext) {
  try {
    if (ext === "pdf") {
      const parsed = await pdfParse(buffer);
      return (parsed.text || "").replace(/\\s+/g, " ").trim();
    }
    if (ext === "docx") {
      const parsed = await mammoth.extractRawText({ buffer });
      return (parsed.value || "").replace(/\\s+/g, " ").trim();
    }
    // Legacy .doc files are retained for download; text extraction is not reliable
    // without a dedicated legacy Word converter.
    return "";
  } catch (error) {
    console.warn("Document text extraction failed:", error.message);
    return "";
  }
}

function normalize(text) {
  return String(text || "").toLowerCase().replace(/[^a-z0-9+#.]+/g, " ").split(/\\s+/).filter(Boolean);
}
function unique(values) { return [...new Set(values)]; }
function screenCvAgainstJob(cvText, jdText, candidate, job) {
  const cv = normalize([cvText, candidate.tags || [], candidate.role || "", candidate.yearsExperience || ""].join(" "));
  const jd = normalize([jdText, job.title || "", job.skills || "", job.description || ""].join(" "));
  const stop = new Set(["with","from","that","this","will","your","have","years","year","work","role","job","the","and","for","are","you","our","their","they","who","what","where","when","must","should","good","strong","required","preferred","experience","candidate","responsibilities","skills"]);
  const terms = unique(jd.filter(t => t.length > 2 && !stop.has(t)));
  const matched = terms.filter(t => cv.includes(t));
  const missing = terms.filter(t => !cv.includes(t));
  const keywordScore = terms.length ? Math.round(matched.length / terms.length * 100) : 0;
  const minExp = Number(job.experienceMin || 0);
  const candidateExp = Number(candidate.yearsExperience || 0);
  const expScore = minExp <= 0 ? 100 : Math.min(100, Math.round(candidateExp / minExp * 100));
  const score = Math.round(keywordScore * 0.8 + expScore * 0.2);
  return { score, matched: matched.slice(0, 30), missing: missing.slice(0, 30), breakdown: { keywordMatch: keywordScore, experienceMatch: expScore }, notes: jdText ? [] : ["JD text could not be extracted; score uses job title, skills and description only."], method: "Rule-based keyword and experience comparison" };
}
module.exports = { extractDocumentText, screenCvAgainstJob };
