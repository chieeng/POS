import { Outlet, useMatch } from 'react-router-dom';
import { PageTitle } from '@/components/page-chrome';
import { CatalogTabs } from './CatalogTabs';

/**
 * Products area (SRS 3.2). Everyone sees the product list; the Owner and Special Sales also
 * manage categories and suppliers. A product's page and Add product have their own header.
 */
export function CatalogLayout() {
  const atList = useMatch('/products') !== null;
  const atCategories = useMatch('/products/categories') !== null;
  const atSuppliers = useMatch('/products/suppliers') !== null;
  const atCount = useMatch('/products/count') !== null;
  const showTabs = atList || atCategories || atSuppliers || atCount;

  return (
    <div className="flex w-full max-w-[860px] flex-col gap-[14px] px-[16px] pt-[4px] pb-[24px] md:px-[26px] md:py-[22px] xl:py-[28px] xl:pl-[16px]">
      {showTabs && (
        <>
          <PageTitle>Products</PageTitle>
          <CatalogTabs />
        </>
      )}
      <Outlet />
    </div>
  );
}
