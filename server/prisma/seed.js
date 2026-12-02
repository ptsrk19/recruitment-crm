// Creates fictional demo records only in the pinned staging Neon branch.
// Requires explicit staging gates and a separate staging connection string.
const { PrismaClient } = require("@prisma/client");
const bcrypt = require("bcryptjs");

const EXPECTED_PROJECT_ID = "spring-cell-08929895";
const EXPECTED_BRANCH_ID = "br-curly-cake-bi7r6h55";
const EXPECTED_DATABASE_HOST = "ep-restless-leaf-biby3cfe.c-5.ap-southeast-1.aws.neon.tech";
const EXPECTED_DATABASE_NAME = "neondb";

function getStagingConfig() {
  if (process.env.SEED_ENVIRONMENT !== "staging") throw new Error("Seed blocked: SEED_ENVIRONMENT must be staging.");
  if (process.env.ALLOW_DEMO_SEED !== "true") throw new Error("Seed blocked: set ALLOW_DEMO_SEED=true to explicitly allow demo data.");
  if (process.env.STAGING_NEON_PROJECT_ID !== EXPECTED_PROJECT_ID) throw new Error("Seed blocked: staging project ID does not match the approved project.");
  if (process.env.STAGING_NEON_BRANCH_ID !== EXPECTED_BRANCH_ID) throw new Error("Seed blocked: staging branch ID does not match the approved branch.");

  const rawUrl = process.env.STAGING_DATABASE_URL;
  if (!rawUrl) throw new Error("Seed blocked: STAGING_DATABASE_URL is required; DATABASE_URL is never used by this script.");
  const url = new URL(rawUrl);
  if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") throw new Error("Seed blocked: only PostgreSQL URLs are accepted.");
  if (url.hostname !== EXPECTED_DATABASE_HOST || process.env.STAGING_DATABASE_HOST !== EXPECTED_DATABASE_HOST) {
    throw new Error("Seed blocked: database host is not the pinned staging endpoint.");
  }
  if (url.pathname.replace(/^\//, "") !== EXPECTED_DATABASE_NAME) throw new Error("Seed blocked: database name must be neondb.");
  if (!url.searchParams.has("sslmode")) throw new Error("Seed blocked: staging connection must specify sslmode.");
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!password || password.length < 16) throw new Error("Seed blocked: provide a staging-only SEED_ADMIN_PASSWORD of at least 16 characters.");
  return { url: rawUrl, password };
}

async function main() {
  const { url, password } = getStagingConfig();
  // Explicit datasource override ensures DATABASE_URL cannot redirect this script.
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    const existingOrganizations = await prisma.organization.count();
    if (existingOrganizations > 0) {
      throw new Error("Seed blocked: staging already contains an organization. Refusing to add duplicate demo tenants.");
    }

    const passwordHash = await bcrypt.hash(password, 12);
    await prisma.$transaction(async (tx) => {
      const org = await tx.organization.create({
        data: {
          name: "Demo Recruitment Workspace (Staging)",
          gstStateCode: "33",
          gstStateName: "Tamil Nadu",
          gstRegistrationType: "REGULAR",
        },
      });

      const client = await tx.client.create({
        data: {
          orgId: org.id,
          name: "Example Technology Client",
          contact: "Alex Example",
          email: "client-contact@example.com",
          industry: "Technology",
          billingRate: 8.33,
          paymentTerms: 30,
        },
      });

      const admin = await tx.user.create({
        data: {
          orgId: org.id,
          role: "ADMIN",
          name: "Staging Admin",
          email: "admin@demo.example",
          passwordHash,
        },
      });

      const recruiter = await tx.user.create({
        data: {
          orgId: org.id,
          role: "RECRUITER",
          name: "Demo Recruiter",
          email: "recruiter@demo.example",
          passwordHash,
        },
      });

      await tx.user.create({
        data: {
          orgId: org.id,
          role: "CLIENT",
          clientId: client.id,
          name: "Example Client User",
          email: "client@demo.example",
          passwordHash,
        },
      });

      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
      const job = await tx.job.create({
        data: {
          orgId: org.id,
          clientId: client.id,
          title: "Senior Software Engineer (Demo)",
          location: "Coimbatore",
          workMode: "Hybrid",
          openPositions: 2,
          skills: "JavaScript, React, Node.js",
          assignedRecruiters: [recruiter.id],
          createdAt: today,
        },
      });

      await tx.candidate.create({
        data: {
          orgId: org.id,
          clientId: client.id,
          jobId: job.id,
          recruiterId: recruiter.id,
          name: "Jordan Example",
          email: "jordan.candidate@example.com",
          role: job.title,
          status: "CV Submitted",
          yearsExperience: 6,
          tags: ["React", "Node.js"],
          createdAt: today,
        },
      });

      // Deliberately do not log passwords or connection details.
      console.log("Staging demo seed completed:", {
        organization: org.name,
        accounts: [admin.email, "recruiter@demo.example", "client@demo.example"],
        demoPasswordConfigured: true,
      });
    });
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error("Staging demo seed failed:", error.message);
  process.exit(1);
});
