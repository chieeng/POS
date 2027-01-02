import { createBrowserRouter, Navigate, Outlet, type RouteObject } from 'react-router-dom';
import { AppShell } from '@/components/AppShell';
import { MyRequestsPage } from '@/features/approvals/MyRequestsPage';
import { CatalogLayout } from '@/features/catalog/CatalogLayout';
import { ProductDetailPage } from '@/features/catalog/ProductDetailPage';
import { ProductsPage } from '@/features/catalog/ProductsPage';
import { CustomerPage } from '@/features/credit/CustomerPage';
import { CustomersPage } from '@/features/credit/CustomersPage';
import { MyValePage } from '@/features/payroll/MyValePage';
import { MyPayslipsPage, PayslipPage } from '@/features/payroll/Payslips';
import { EnrollTotpPage } from '@/features/auth/EnrollTotpPage';
import { ROLE_HOME, WORKING_ROLES } from '@/features/auth/roles';
import { SetPasswordPage } from '@/features/auth/SetPasswordPage';
import { CountDrawerPage } from '@/features/drawer/CountDrawerPage';
import { DrawerPage } from '@/features/drawer/DrawerPage';
import { CorrectSalePage } from '@/features/sales/CorrectSalePage';
import { SaleDetailPage } from '@/features/sales/SaleDetailPage';
import { SalesHistoryPage } from '@/features/sales/SalesHistoryPage';
import { AttendancePage } from '@/features/attendance/AttendancePage';
import { SellPage } from '@/features/sales/SellPage';
import {
  DrawerReportRedirect,
  RequireRole,
  RoleRedirect,
  SettingsIndex,
  SignInRoute,
} from './guards';
import { PageLoading, PageProblem } from './PageProblem';
import { ProtectedLayout } from './ProtectedLayout';
import { SET_PASSWORD_PATH, TWO_STEP_SETUP_PATH } from './paths';

type OwnerPages = typeof import('./ownerPages');
type StockPages = typeof import('./stockPages');
type ViewerPages = typeof import('./viewerPages');

// Selling, the drawer and everything staff need offline stay in the main file. The service
// worker keeps the other two on the phone as well, so they also open without internet.
const ownerPage = (name: keyof OwnerPages) => async () => ({
  Component: (await import('./ownerPages'))[name],
});
const stockPage = (name: keyof StockPages) => async () => ({
  Component: (await import('./stockPages'))[name],
});
const viewerPage = (name: keyof ViewerPages) => async () => ({
  Component: (await import('./viewerPages'))[name],
});

// There is deliberately no sign-up route: accounts are created only by the Owner (SEC-01).
const pages: RouteObject[] = [
  { path: '/sign-in', element: <SignInRoute /> },
  { path: SET_PASSWORD_PATH, element: <SetPasswordPage /> },
  {
    element: <ProtectedLayout />,
    children: [
      { path: '/', element: <RoleRedirect /> },
      { path: TWO_STEP_SETUP_PATH, element: <EnrollTotpPage /> },
      {
        element: <AppShell />,
        children: [
          {
            element: <Outlet />,
            errorElement: <PageProblem inShell />,
            children: [
              {
                element: <RequireRole role="owner" />,
                children: [
                  { path: ROLE_HOME.owner, lazy: ownerPage('HomePage') },
                  { path: '/approvals', lazy: ownerPage('ApprovalsPage') },
                  // REP-01 to REP-06, behind the Reports switch (Dec 3, 2026).
                  { path: '/reports', lazy: ownerPage('ReportsPage') },
                  // PAY-01 to PAY-09, behind the Payroll switch (the owner, Dec 6, 2026).
                  { path: '/payroll', lazy: ownerPage('PayrollPage') },
                  { path: '/payroll/runs/:runId', lazy: ownerPage('PayRunPage') },
                  { path: '/payroll/history', lazy: ownerPage('PayHistoryPage') },
                  // SHIFT-04: the report is on the Cash drawer screen now; old links still work.
                  { path: '/drawer/report', element: <DrawerReportRedirect /> },
                  {
                    path: '/settings',
                    lazy: ownerPage('SettingsLayout'),
                    children: [
                      { index: true, element: <SettingsIndex /> },
                      { path: 'store', lazy: ownerPage('StoreSettingsPage') },
                      { path: 'attendance', lazy: ownerPage('AttendanceSettingsPage') },
                      { path: 'features', lazy: ownerPage('FeaturesPage') },
                      { path: 'users', lazy: ownerPage('UsersPage') },
                      { path: 'users/new', lazy: ownerPage('AddUserPage') },
                      { path: 'users/:uid', lazy: ownerPage('UserDetailPage') },
                      { path: 'audit-log', lazy: ownerPage('AuditLogPage') },
                      { path: 'backups', lazy: ownerPage('BackupsPage') },
                    ],
                  },
                ],
              },
              {
                // INV-02: stock-in by the Owner and Special Sales.
                element: <RequireRole role={['owner', 'special_sales']} />,
                children: [
                  { path: '/stock-in', lazy: stockPage('StockInListPage') },
                  { path: '/stock-in/new', lazy: stockPage('NewStockInPage') },
                  { path: '/stock-in/:receiptId', lazy: stockPage('StockReceiptPage') },
                ],
              },
              {
                // AUTH-06: the view-only Owner's five pages.
                element: <RequireRole role="viewer" />,
                children: [
                  { path: ROLE_HOME.viewer, lazy: viewerPage('StorePage') },
                  { path: '/store/stock', lazy: viewerPage('StockPage') },
                  { path: '/live-sales', lazy: viewerPage('LiveSalesPage') },
                  { path: '/staff', lazy: viewerPage('StaffPage') },
                  { path: '/staff/:id', lazy: viewerPage('PersonPage') },
                ],
              },
              {
                // ATT-01: everyone who clocks in (the Admin sees a note unless they do).
                element: <RequireRole role={[...WORKING_ROLES, 'attendance']} />,
                children: [{ path: '/attendance', element: <AttendancePage /> }],
              },
              {
                // AUTH-07: Attendance's other page.
                element: <RequireRole role="attendance" />,
                children: [{ path: '/my-vale', element: <MyValePage /> }],
              },
              {
                // Everyone who sells; the others go back to their own first page.
                element: <RequireRole role={WORKING_ROLES} />,
                children: [
                  {
                    // SRS 6.1: everyone sees products; the Owner and Special Sales add products and
                    // manage categories and suppliers. The database enforces the same rules.
                    path: '/products',
                    element: <CatalogLayout />,
                    children: [
                      { index: true, element: <ProductsPage /> },
                      {
                        element: <RequireRole role={['owner', 'special_sales']} />,
                        children: [
                          { path: 'new', lazy: stockPage('AddProductPage') },
                          { path: 'categories', lazy: stockPage('CategoriesPage') },
                          { path: 'suppliers', lazy: stockPage('SuppliersPage') },
                          // INV-07, behind the Physical count switch.
                          { path: 'count', lazy: stockPage('CountPage') },
                        ],
                      },
                      { path: ':productId', element: <ProductDetailPage /> },
                    ],
                  },
                  // SRS 6.1: every role opens the day's drawer and records cash in and out.
                  { path: '/drawer', element: <DrawerPage /> },
                  {
                    // SHIFT-03: the Owner or Special Sales counts and closes it.
                    element: <RequireRole role={['owner', 'special_sales']} />,
                    children: [{ path: '/drawer/count', element: <CountDrawerPage /> }],
                  },
                  // POS-01, SRS 6.1: every role sells. Staff start here.
                  { path: '/sell', element: <SellPage /> },
                  // The staff homes before build step 9, kept for bookmarks and installed apps.
                  { path: '/special-sales', element: <Navigate to="/sell" replace /> },
                  // CRED-01 to CRED-05, behind the Utang switch: every role (SRS 6.1).
                  { path: '/customers', element: <CustomersPage /> },
                  { path: '/customers/:customerId', element: <CustomerPage /> },
                  { path: '/sales', element: <SalesHistoryPage /> },
                  { path: '/sales/:saleId', element: <SaleDetailPage /> },
                  // POS-11, behind the Sale corrections switch.
                  { path: '/sales/:saleId/correct', element: <CorrectSalePage /> },
                  {
                    // APPR-05: Special Sales and Sales follow their requests (Sales: voids, step 10).
                    element: <RequireRole role={['special_sales', 'sales']} />,
                    children: [
                      { path: '/requests', element: <MyRequestsPage /> },
                      // PAY-08: their own finalized payslips, behind the Payroll switch.
                      { path: '/my-payslips', element: <MyPayslipsPage /> },
                    ],
                  },
                  // PAY-08: one payslip; the Owner's any, staff only their own (Row Level Security).
                  { path: '/payslips/:payslipId', element: <PayslipPage /> },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
  { path: '*', element: <Navigate to="/" replace /> },
];

export const routes: RouteObject[] = [
  {
    element: <Outlet />,
    errorElement: <PageProblem />,
    HydrateFallback: PageLoading,
    children: pages,
  },
];

export function createAppRouter() {
  return createBrowserRouter(routes);
}
