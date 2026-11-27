This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Department deployment

The application supports departments and cohorts by program, level, stream, and entry year. On an existing single-class database, run [`migrations/001_department_cohorts.sql`](./migrations/001_department_cohorts.sql), then [`migrations/002_departments.sql`](./migrations/002_departments.sql) in the Neon SQL editor. These idempotent migrations preserve students, courses, sessions, and attendance records, create the initial **BSc HRM Level 300** cohort, and assign it to the **Human Resource Management** department.

For a new database, run [`schema.sql`](./schema.sql), then both migrations above in order. The default department login is intentionally disabled until the Super Admin sets its username/password in the department account manager. Keep `DATABASE_URL`, `ADMIN_PASSWORD`, and `ADMIN_SESSION_SECRET` configured in local environment settings and Vercel; do not commit `.env` files.

The `/admin` Super Admin home lists department summary cards and manages each department's login credentials. Department administrators sign in with their department username/password and land on that department's levels. Course reps sign in with their student index number and PIN and land directly in their assigned cohort. Reps are scoped to that cohort and can manage its courses, roster, and attendance sessions. A rep's initial PIN and any reset PIN are shown only once in the workspace.

The roster generator creates entries with the index number as a temporary name. Use the paste importer to replace those names; it accepts comma-separated or tab-separated index/name rows. Attendance exports are available as CSV from each cohort dashboard and from individual past sessions.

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
