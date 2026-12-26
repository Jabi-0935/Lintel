import { lazy, Suspense } from 'react';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { PageSkeleton } from '@/components/Skeletons';
import { AppShell } from './AppShell';
import { GuestRoute, ProtectedRoute } from './RouteGuard';
import { NotFoundPage, RoutePlaceholder } from './RoutePlaceholder';

const LoginPage = lazy(() =>
  import('@/features/auth/LoginPage').then((m) => ({ default: m.LoginPage }))
);
const RegisterPage = lazy(() =>
  import('@/features/auth/RegisterPage').then((m) => ({ default: m.RegisterPage }))
);
const ForgotPasswordPage = lazy(() =>
  import('@/features/auth/ForgotPasswordPage').then((m) => ({ default: m.ForgotPasswordPage }))
);
const ResetPasswordPage = lazy(() =>
  import('@/features/auth/ResetPasswordPage').then((m) => ({ default: m.ResetPasswordPage }))
);
const HomeStubPage = lazy(() =>
  import('@/features/home-stub/HomeStubPage').then((m) => ({ default: m.HomeStubPage }))
);
const MenuPage = lazy(() =>
  import('@/features/menu/MenuPage').then((m) => ({ default: m.MenuPage }))
);
const PropertiesListPage = lazy(() =>
  import('@/features/properties/PropertiesListPage').then((m) => ({
    default: m.PropertiesListPage,
  }))
);
const PropertyDetailPage = lazy(() =>
  import('@/features/properties/PropertyDetailPage').then((m) => ({
    default: m.PropertyDetailPage,
  }))
);
const UnitsListPage = lazy(() =>
  import('@/features/units/UnitsListPage').then((m) => ({ default: m.UnitsListPage }))
);
const UnitDetailWithTenanciesPage = lazy(() =>
  import('@/features/tenancies/UnitDetailWithTenanciesPage').then((m) => ({
    default: m.UnitDetailWithTenanciesPage,
  }))
);
const TenantsListPage = lazy(() =>
  import('@/features/tenants/TenantsListPage').then((m) => ({ default: m.TenantsListPage }))
);
const TenantDetailPage = lazy(() =>
  import('@/features/tenants/TenantDetailPage').then((m) => ({ default: m.TenantDetailPage }))
);
const CreateTenancyWizard = lazy(() =>
  import('@/features/tenancies/CreateTenancyWizard').then((m) => ({
    default: m.CreateTenancyWizard,
  }))
);
const TenancyDetailWithLedgerPage = lazy(() =>
  import('@/features/ledger/TenancyDetailWithLedgerPage').then((m) => ({
    default: m.TenancyDetailWithLedgerPage,
  }))
);
const TenancyLedgerPage = lazy(() =>
  import('@/features/ledger/TenancyLedgerPage').then((m) => ({ default: m.TenancyLedgerPage }))
);
const MoneyTabPage = lazy(() =>
  import('@/features/ledger/MoneyTabPage').then((m) => ({ default: m.MoneyTabPage }))
);

function LazyScreen({ children }: { children: React.ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-[1200px] p-4 lg:p-7">
          <PageSkeleton />
        </div>
      }
    >
      {children}
    </Suspense>
  );
}

const router = createBrowserRouter([
  {
    element: <GuestRoute />,
    children: [
      {
        path: '/login',
        element: (
          <LazyScreen>
            <LoginPage />
          </LazyScreen>
        ),
      },
      {
        path: '/register',
        element: (
          <LazyScreen>
            <RegisterPage />
          </LazyScreen>
        ),
      },
      {
        path: '/forgot-password',
        element: (
          <LazyScreen>
            <ForgotPasswordPage />
          </LazyScreen>
        ),
      },
      {
        path: '/reset-password',
        element: (
          <LazyScreen>
            <ResetPasswordPage />
          </LazyScreen>
        ),
      },
    ],
  },
  {
    element: <ProtectedRoute />,
    children: [
      {
        element: <AppShell />,
        children: [
          {
            path: '/',
            element: (
              <LazyScreen>
                <HomeStubPage />
              </LazyScreen>
            ),
          },
          {
            path: '/menu',
            element: (
              <LazyScreen>
                <MenuPage />
              </LazyScreen>
            ),
          },
          // Append-only Wave 2+ routes: replace placeholders or append sub-routes below.
          {
            path: '/properties',
            element: (
              <LazyScreen>
                <PropertiesListPage />
              </LazyScreen>
            ),
          },
          {
            path: '/properties/:id',
            element: (
              <LazyScreen>
                <PropertyDetailPage />
              </LazyScreen>
            ),
          },
          {
            path: '/units',
            element: (
              <LazyScreen>
                <UnitsListPage />
              </LazyScreen>
            ),
          },
          {
            path: '/units/:id',
            element: (
              <LazyScreen>
                <UnitDetailWithTenanciesPage />
              </LazyScreen>
            ),
          },
          {
            path: '/tenants',
            element: (
              <LazyScreen>
                <TenantsListPage />
              </LazyScreen>
            ),
          },
          {
            path: '/tenants/:id',
            element: (
              <LazyScreen>
                <TenantDetailPage />
              </LazyScreen>
            ),
          },
          {
            path: '/tenancies/new',
            element: (
              <LazyScreen>
                <CreateTenancyWizard />
              </LazyScreen>
            ),
          },
          {
            path: '/tenancies/:id',
            element: (
              <LazyScreen>
                <TenancyDetailWithLedgerPage />
              </LazyScreen>
            ),
          },
          {
            path: '/tenancies/:id/ledger',
            element: (
              <LazyScreen>
                <TenancyLedgerPage />
              </LazyScreen>
            ),
          },
          {
            path: '/money',
            element: (
              <LazyScreen>
                <MoneyTabPage />
              </LazyScreen>
            ),
          },
          {
            path: '/bills',
            element: (
              <RoutePlaceholder
                title="Utility Bills"
                subtitle="Phase 5"
                description="Electricity, water, and municipal bill splits will appear here."
              />
            ),
          },
          {
            path: '/documents',
            element: (
              <RoutePlaceholder
                title="Documents"
                subtitle="Phase 7"
                description="Agreements, IDs, and payment proofs will appear here."
              />
            ),
          },
        ],
      },
    ],
  },
  { path: '*', element: <NotFoundPage /> },
]);

export function AppRouter() {
  return <RouterProvider router={router} />;
}
