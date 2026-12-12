import { createBrowserRouter, Navigate, Outlet, useLocation, useRouteError } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { AuthProvider, useAuth } from './auth'
import { api } from './lib/api'
import Layout from './components/Layout'
import { Alert, PageLoader } from './components/ui'
import LoginPage from './pages/LoginPage'
import SetupPage from './pages/SetupPage'
import RecoverPage from './pages/RecoverPage'
import ChangePasswordPage from './pages/ChangePasswordPage'
import DashboardPage from './pages/DashboardPage'
import ProceduresPage from './pages/ProceduresPage'
import NewProcedurePage from './pages/NewProcedurePage'
import ProcedurePage from './pages/ProcedurePage'
import VersionPage from './pages/VersionPage'
import VersionEditPage from './pages/VersionEditPage'
import PrintPage from './pages/PrintPage'
import NotificationsPage from './pages/NotificationsPage'
import UsersPage from './pages/admin/UsersPage'
import DepartmentsPage from './pages/admin/DepartmentsPage'
import CategoriesPage from './pages/admin/CategoriesPage'
import SettingsPage from './pages/admin/SettingsPage'
import AuditPage from './pages/admin/AuditPage'
import ProductsPage from './pages/admin/ProductsPage'
import FormsPage from './pages/forms/FormsPage'
import NewFormPage from './pages/forms/NewFormPage'
import FormPage from './pages/forms/FormPage'
import FormEditPage from './pages/forms/FormEditPage'
import FormPrintPage from './pages/forms/FormPrintPage'
import type { Role } from './lib/domain'

function Root() {
  return (
    <AuthProvider>
      <Outlet />
    </AuthProvider>
  )
}

/** يتطلب جلسة صالحة؛ وإلا يوجّه للدخول (أو للتهيئة إن لم يُنشأ أي مستخدم بعد). */
function RequireAuth() {
  const { me, loading } = useAuth()
  const location = useLocation()
  const setup = useQuery({
    queryKey: ['setup-status'],
    queryFn: () => api<{ required: boolean }>('/setup/status'),
    enabled: !loading && !me,
  })
  if (loading) return <PageLoader />
  if (!me) {
    if (setup.isPending) return <PageLoader />
    if (setup.data?.required) return <Navigate to="/setup" replace />
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />
  }
  if (me.mustChangePassword && location.pathname !== '/account/password') return <Navigate to="/account/password" replace />
  return <Outlet />
}

function RequireRole({ roles }: { roles: Role[] }) {
  const { can } = useAuth()
  return can(...roles) ? <Outlet /> : <Alert>لا تملك صلاحية الوصول لهذه الصفحة.</Alert>
}

function ErrorPage() {
  const error = useRouteError()
  console.error(error)
  return (
    <div className="mx-auto max-w-lg p-10">
      <Alert>حدث خطأ غير متوقع في الواجهة. حدّث الصفحة وحاول مرة أخرى.</Alert>
    </div>
  )
}

export const router = createBrowserRouter([
  {
    element: <Root />,
    errorElement: <ErrorPage />,
    children: [
      { path: '/login', element: <LoginPage /> },
      { path: '/setup', element: <SetupPage /> },
      { path: '/recover', element: <RecoverPage /> },
      {
        element: <RequireAuth />,
        children: [
          { path: '/versions/:id/print', element: <PrintPage /> },
          { path: '/forms/:id/print', element: <FormPrintPage /> },
          {
            element: <Layout />,
            children: [
              { index: true, element: <DashboardPage /> },
              { path: '/account/password', element: <ChangePasswordPage /> },
              { path: '/procedures', element: <ProceduresPage /> },
              { path: '/procedures/new', element: <NewProcedurePage /> },
              { path: '/procedures/:id', element: <ProcedurePage /> },
              { path: '/versions/:id', element: <VersionPage /> },
              { path: '/versions/:id/edit', element: <VersionEditPage /> },
              { path: '/forms', element: <FormsPage /> },
              { path: '/forms/new', element: <NewFormPage /> },
              { path: '/forms/:id', element: <FormPage /> },
              { path: '/forms/:id/edit', element: <FormEditPage /> },
              { path: '/notifications', element: <NotificationsPage /> },
              {
                element: <RequireRole roles={['admin']} />,
                children: [
                  { path: '/admin/users', element: <UsersPage /> },
                  { path: '/admin/departments', element: <DepartmentsPage /> },
                  { path: '/admin/settings', element: <SettingsPage /> },
                ],
              },
              {
                element: <RequireRole roles={['quality']} />,
                children: [
                  { path: '/admin/categories', element: <CategoriesPage /> },
                  { path: '/admin/products', element: <ProductsPage /> },
                  { path: '/admin/audit', element: <AuditPage /> },
                ],
              },
              { path: '*', element: <Alert kind="info">الصفحة غير موجودة.</Alert> },
            ],
          },
        ],
      },
    ],
  },
])
