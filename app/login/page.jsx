import AdminLoginPage from "../admin/login/page";

export default async function LoginPage({ searchParams }) {
  const { role } = await searchParams;
  return <AdminLoginPage showAdminAccess={role === "admin"} />;
}
