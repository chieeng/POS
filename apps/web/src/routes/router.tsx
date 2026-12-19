import { createBrowserRouter, Navigate, type RouteObject } from 'react-router-dom';
import { AppShell } from '@/components/AppShell';
import { ApprovalsPage } from '@/features/approvals/ApprovalsPage';
import { MyRequestsPage } from '@/features/approvals/MyRequestsPage';
import { AuditLogPage } from '@/features/audit/AuditLogPage';
import { AddProductPage } from '@/features/catalog/AddProductPage';
import { CatalogLayout } from '@/features/catalog/CatalogLayout';
import { CategoriesPage } from '@/features/catalog/CategoriesPage';
import { ProductDetailPage } from '@/features/catalog/ProductDetailPage';
import { ProductsPage } from '@/features/catalog/ProductsPage';
import { SuppliersPage } from '@/features/catalog/SuppliersPage';
import { BackupsPage } from '@/features/backups/BackupsPage';
import { AttendanceSettingsPage } from '@/features/store/AttendanceSettingsPage';
import { FeaturesPage } from '@/features/switches/FeaturesPage';
import { CustomerPage } from '@/features/credit/CustomerPage';
import { CustomersPage } from '@/features/credit/CustomersPage';
import { PayHistoryPage } from '@/features/payroll/PayHistoryPage';
import { PayrollPage } from '@/features/payroll/PayrollPage';
import { PayRunPage } from '@/features/payroll/PayRuns';
import { MyPayslipsPage, PayslipPage } from '@/features/payroll/Payslips';
import { ReportsPage } from '@/features/reports/ReportsPage';
import { CountPage } from '@/features/stock/CountPage';
import { NewStockInPage } from '@/features/stock/NewStockInPage';
import { StockInListPage } from '@/features/stock/StockInListPage';
import { StockReceiptPage } from '@/features/stock/StockReceiptPage';
import { StoreSettingsPage } from '@/features/store/StoreSettingsPage';
import { EnrollTotpPage } from '@/features/auth/EnrollTotpPage';
import { ROLE_HOME } from '@/features/auth/roles';
import { SetPasswordPage } from '@/features/auth/SetPasswordPage';
import { CountDrawerPage } from '@/features/drawer/CountDrawerPage';
import { DrawerPage } from '@/features/drawer/DrawerPage';
import { DrawerReportPage } from '@/features/drawer/DrawerReportPage';
import { HomePage } from '@/features/home/HomePage';
import { CorrectSalePage } from '@/features/sales/CorrectSalePage';
import { SaleDetailPage } from '@/features/sales/SaleDetailPage';
import { SalesHistoryPage } from '@/features/sales/SalesHistoryPage';
import { AttendancePage } from '@/features/attendance/AttendancePage';
import { SellPage } from '@/features/sales/SellPage';
import { SettingsLayout } from '@/features/settings/SettingsLayout';
import { AddUserPage } from '@/features/users/AddUserPage';
import { UserDetailPage } from '@/features/users/UserDetailPage';
import { UsersPage } from '@/features/users/UsersPage';
import { RequireRole, RoleRedirect, SettingsIndex, SignInRoute } from './guards';
import { ProtectedLayout } from './ProtectedLayout';
import { SET_PASSWORD_PATH, TWO_STEP_SETUP_PATH } from './paths';

// There is deliberately no sign-up route: accounts are created only by the Owner (SEC-01).
export const routes: RouteObject[] = [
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
            element: <RequireRole role="owner" />,
            children: [
              { path: ROLE_HOME.owner, element: <HomePage /> },
              { path: '/approvals', element: <ApprovalsPage /> },
              // REP-01 to REP-06, behind the Reports switch (Dec 3, 2026).
              { path: '/reports', element: <ReportsPage /> },
              // PAY-01 to PAY-09, behind the Payroll switch (the owner, Dec 6, 2026).
              { path: '/payroll', element: <PayrollPage /> },
              { path: '/payroll/runs/:runId', element: <PayRunPage /> },
              { path: '/payroll/history', element: <PayHistoryPage /> },
              // SHIFT-04: the Owner's daily drawer report.
              { path: '/drawer/report', element: <DrawerReportPage /> },
              {
                path: '/settings',
                element: <SettingsLayout />,
                children: [
                  { index: true, element: <SettingsIndex /> },
                  { path: 'store', element: <StoreSettingsPage /> },
                  { path: 'attendance', element: <AttendanceSettingsPage /> },
                  { path: 'features', element: <FeaturesPage /> },
                  { path: 'users', element: <UsersPage /> },
                  { path: 'users/new', element: <AddUserPage /> },
                  { path: 'users/:uid', element: <UserDetailPage /> },
                  { path: 'audit-log', element: <AuditLogPage /> },
                  { path: 'backups', element: <BackupsPage /> },
                ],
              },
            ],
          },
          {
            // INV-02: stock-in by the Owner and Special Sales.
            element: <RequireRole role={['owner', 'special_sales']} />,
            children: [
              { path: '/stock-in', element: <StockInListPage /> },
              { path: '/stock-in/new', element: <NewStockInPage /> },
              { path: '/stock-in/:receiptId', element: <StockReceiptPage /> },
            ],
          },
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
                  { path: 'new', element: <AddProductPage /> },
                  { path: 'categories', element: <CategoriesPage /> },
                  { path: 'suppliers', element: <SuppliersPage /> },
                  // INV-07, behind the Physical count switch.
                  { path: 'count', element: <CountPage /> },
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
          // ATT-01: every role reaches its own clock (the Owner sees a note unless they clock in).
          { path: '/attendance', element: <AttendancePage /> },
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
  { path: '*', element: <Navigate to="/" replace /> },
];

export function createAppRouter() {
  return createBrowserRouter(routes);
}
