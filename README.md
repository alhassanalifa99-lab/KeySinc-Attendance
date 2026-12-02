This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Department deployment

The application supports departments and cohorts by program, level, stream, and entry year. On an existing single-class database, run [`migrations/001_department_cohorts.sql`](./migrations/001_department_cohorts.sql), then [`migrations/002_departments.sql`](./migrations/002_departments.sql) in the Neon SQL editor. These idempotent migrations preserve students, courses, sessions, and attendance records, create the initial **BSc HRM Level 300** cohort, and assign it to the **Human Resource Management** department.

For a new database, run [`schema.sql`](./schema.sql), then migrations `001`–`004` in order. The default department login is intentionally disabled until a Faculty / Dean account sets its username/password in the department account manager. Keep `DATABASE_URL`, `ADMIN_PASSWORD`, and `ADMIN_SESSION_SECRET` configured in local environment settings and Vercel; the latter two remain server-side break-glass and legacy-session settings and are not presented as a login option. Do not commit `.env` files.

The visible login hierarchy is Faculty / Dean, Department / HOD, then Course Rep. The `/admin` entry routes each account to its appropriate faculty, department, or cohort workspace. Faculty / Dean accounts manage departments within their faculty; Department / HOD accounts manage their levels and cohorts. Course Reps sign in with their student index number and PIN and land directly in their assigned cohort. Reps are scoped to that cohort and can manage its courses, roster, and attendance sessions. A rep's initial PIN and any reset PIN are shown only once in the workspace.

The roster generator creates entries with the index number as a temporary name. Use the paste importer to replace those names; it accepts comma-separated or tab-separated index/name rows. Attendance exports are available as CSV from each cohort dashboard and from individual past sessions.

## UDS faculties and anonymous lecturer evaluations

After migrations `001_department_cohorts.sql` and `002_departments.sql`, run [`migrations/003_uds_faculties_and_evaluations.sql`](./migrations/003_uds_faculties_and_evaluations.sql). It creates the default **School of Business / SOB / City Campus** faculty, assigns existing departments to it, and creates the evaluation tables without moving or deleting attendance or roster data. Set the initial faculty login credentials from the faculty account screen before using the faculty login.

Faculty / Dean accounts can manage only their own departments and download that faculty's UDS Quality Assurance report. Department / HOD and Course Rep accounts retain their respective scopes.

Configure `EVALUATION_HASH_SECRET` as a separate long random secret in production. Evaluation submission uses HMAC-SHA256 of the evaluation window ID and normalized student index number solely for duplicate prevention. The original index number is not written to evaluation storage; lecturer score/comment rows are stored separately from hashed receipts. If `EVALUATION_HASH_SECRET` is unset, `ADMIN_PASSWORD` is used as the HMAC key.

After migrations `001`–`003`, apply [`migrations/004_student_status_and_promotion.sql`](./migrations/004_student_status_and_promotion.sql). Student status defaults to `active`; only active students can sign attendance or submit evaluations. Faculty / Dean and Department / HOD accounts can update roster status and promote a class. Active students move to the next level while withheld, deferred, and dropped students remain in their current cohort; promoting Level 400 graduates active students and archives the cohort. Course Rep access remains limited to its assigned cohort.

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
