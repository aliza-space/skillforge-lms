/**
 * Idempotently applies least-privilege SELECT grants for the `reco_readonly` PostgreSQL role
 * immediately after `prisma migrate deploy`, ensuring fresh empty databases work automatically.
 */
const { PrismaClient } = require('@prisma/client');

async function main() {
  const prisma = new PrismaClient();
  try {
    const roleRows = await prisma.$queryRawUnsafe(
      "SELECT 1 AS exists FROM pg_roles WHERE rolname = 'reco_readonly'",
    );
    if (!Array.isArray(roleRows) || roleRows.length === 0) {
      console.log('[apply-reco-grants] reco_readonly role not present; skipping grants.');
      return;
    }

    const statements = [
      'ALTER ROLE reco_readonly SET default_transaction_read_only = on',
      'REVOKE ALL ON SCHEMA public FROM reco_readonly',
      'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM reco_readonly',
      'GRANT USAGE ON SCHEMA public TO reco_readonly',
      `GRANT SELECT ON TABLE
        "Course",
        "CourseSkill",
        "Skill",
        "UserSkill",
        "Enrollment",
        "Progress",
        "Rating",
        "Wishlist",
        "Interaction"
      TO reco_readonly`,
      'GRANT SELECT ("id", "name", "role", "isActive") ON TABLE "User" TO reco_readonly',
    ];

    for (const sql of statements) {
      await prisma.$executeRawUnsafe(sql);
    }
    console.log('[apply-reco-grants] Applied least-privilege SELECT grants to reco_readonly.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('[apply-reco-grants] Failed:', err);
  process.exit(1);
});
