/**
 * Locked user navigation (docs/design/navigation-batch1: order, page map and
 * Settings submenu). Routes follow the page map under the `/app` prefix.
 * Icons are resolved by key in the Sidebar component.
 */
export type NavChild = { label: string; href: string };
export type NavItem = { key: string; label: string; href: string; children?: NavChild[]; divider?: boolean; exact?: boolean };

export type NavGroup = { key: string; label?: string; items: NavItem[]; sellerOnly?: boolean };

/**
 * User navigation, V2 guide §2.1 (single-column sidebar): Dashboard and
 * projects, SEO Engineering, Digital Assets, Marketplace (switch into the
 * buyer / seller dashboards), Integrations, Finances (sellers only) and
 * Account. Each group collapses; the active group opens by default.
 */
export const APP_NAV_GROUPS: NavGroup[] = [
  {
    key: 'home',
    items: [
      { key: 'dashboard', label: 'Dashboard', href: '/app/dashboard' },
      { key: 'projects', label: 'My Projects', href: '/app/projects' },
    ],
  },
  {
    key: 'seo',
    label: 'SEO Engineering',
    items: [
      { key: 'audit', label: 'On-Page SEO Audit', href: '/app/audit' },
      { key: 'optimization', label: 'Optimization Center', href: '/app/optimize' },
      {
        key: 'editor',
        label: 'On-Page SEO Editor',
        href: '/app/editor',
        children: [
          { label: 'Documents', href: '/app/editor' },
          { label: 'Editor Studio', href: '/app/editor/studio' },
        ],
      },
      { key: 'content', label: 'Content Strategy', href: '/app/content' },
      {
        key: 'keywords',
        label: 'Keyword Research',
        href: '/app/keywords',
        children: [
          { label: 'Overview', href: '/app/keywords' },
          { label: 'Keyword Explorer', href: '/app/keywords/explorer' },
          { label: 'Keyword Lists', href: '/app/keywords/lists' },
          { label: 'Keyword Clusters', href: '/app/keywords/clusters' },
          { label: 'SERP Analysis', href: '/app/keywords/serp' },
        ],
      },
      {
        key: 'geo',
        label: 'AI Search (GEO)',
        href: '/app/geo',
        children: [
          { label: 'Overview', href: '/app/geo' },
          { label: 'History', href: '/app/geo/history' },
          { label: 'Competitors', href: '/app/geo/competitors' },
          { label: 'Sources & Citations', href: '/app/geo/citations' },
        ],
      },
      { key: 'content-audit', label: 'Content Audit', href: '/app/content/audit' },
      { key: 'valuation', label: 'Website Value Calculator', href: '/website-value' },
    ],
  },
  {
    key: 'assets',
    label: 'Digital Assets',
    items: [
      { key: 'assets-dashboard', label: 'Digital Assets Dashboard', href: '/app/assets', exact: true },
      { key: 'portfolio', label: 'My Portfolio', href: '/app/assets/portfolio' },
      { key: 'asset-new', label: 'Add Digital Asset', href: '/app/assets/new' },
      { key: 'acquisitions', label: 'Acquisition Analyzer', href: '/app/assets/acquisitions' },
      { key: 'improvement', label: 'Improvement Workspace', href: '/app/assets/improvement' },
      { key: 'asset-projects', label: 'Digital Asset Projects', href: '/app/assets/projects' },
      { key: 'asset-performance', label: 'Performance & Reports', href: '/app/assets/performance' },
    ],
  },
  {
    key: 'marketplace',
    label: 'Marketplace',
    items: [
      { key: 'market-buyer', label: 'Marketplace Dashboard', href: '/buyer', exact: true },
      { key: 'market-browse', label: 'Browse Digital Assets', href: '/buyer/browse' },
      { key: 'market-sell', label: 'Sell a Digital Asset', href: '/seller/listings/new' },
      { key: 'market-listings', label: 'My Listings', href: '/seller/listings' },
      { key: 'market-inquiries', label: 'My Inquiries', href: '/buyer/inquiries' },
      { key: 'market-purchases', label: 'My Purchases', href: '/buyer/purchases' },
      { key: 'market-transactions', label: 'Orders & Transactions', href: '/buyer/transactions' },
      { key: 'market-messages', label: 'Messages', href: '/buyer/messages' },
      { key: 'market-seller', label: 'Seller Tools', href: '/seller', exact: true },
    ],
  },
  {
    key: 'integrations',
    label: 'Integrations',
    items: [
      { key: 'integrations-dashboard', label: 'Integrations Dashboard', href: '/app/integrations', exact: true },
      { key: 'connected-accounts', label: 'Connected Accounts', href: '/app/integrations/accounts' },
      { key: 'data-connections', label: 'Data Connections', href: '/app/integrations/data' },
      { key: 'connection-activity', label: 'Connection Activity', href: '/app/integrations/activity' },
    ],
  },
  {
    key: 'finances',
    label: 'Finances',
    sellerOnly: true,
    items: [
      { key: 'fin-overview', label: 'Financial Overview', href: '/seller/payouts', exact: true },
      { key: 'fin-earnings', label: 'Earnings Overview', href: '/seller/payouts/earnings' },
      { key: 'fin-payouts', label: 'Payouts', href: '/seller/payouts/history' },
      { key: 'fin-methods', label: 'Payout Methods', href: '/seller/payouts/method' },
      { key: 'fin-refunds', label: 'Refunds & Disputes', href: '/seller/payouts/disputes' },
      { key: 'fin-tax', label: 'Tax & Statements', href: '/seller/payouts/statements' },
    ],
  },
  {
    key: 'account',
    items: [
      { key: 'reports', label: 'Reports', href: '/app/reports', divider: true },
      { key: 'usage', label: 'Usage & Credits', href: '/app/usage' },
      { key: 'billing', label: 'Billing & Plan', href: '/app/billing' },
      { key: 'guides', label: 'Guides', href: '/guides' },
      { key: 'support', label: 'Support', href: '/app/help' },
      {
        key: 'settings',
        label: 'Settings',
        href: '/app/settings',
        children: [
          { label: 'Account', href: '/app/settings/account' },
          { label: 'Workspace', href: '/app/settings/workspace' },
          { label: 'Project Defaults', href: '/app/settings/project-defaults' },
          { label: 'Integrations', href: '/app/settings/integrations' },
          { label: 'AI & GEO Preferences', href: '/app/settings/ai-geo' },
          { label: 'Notifications', href: '/app/settings/notifications' },
          { label: 'Billing & Plan', href: '/app/settings/billing' },
          { label: 'Data & Privacy', href: '/app/settings/privacy' },
          { label: 'Account Restrictions', href: '/app/settings/restrictions' },
          { label: 'Partner Program', href: '/app/settings/partner' },
        ],
      },
    ],
  },
];

/** Buyer Dashboard: its own compact navigation, no SEO tools, credits or upsells (V2 guide §3.1). */
export const BUYER_NAV_GROUPS: NavGroup[] = [
  {
    key: 'buyer',
    label: 'Marketplace',
    items: [
      { key: 'buyer-dashboard', label: 'Buyer Dashboard', href: '/buyer', exact: true },
      { key: 'market-browse', label: 'Browse Digital Assets', href: '/buyer/browse' },
      { key: 'saved', label: 'Saved Listings', href: '/buyer/saved' },
      { key: 'market-inquiries', label: 'My Inquiries', href: '/buyer/inquiries' },
      { key: 'offers', label: 'My Offers', href: '/buyer/offers' },
      { key: 'market-purchases', label: 'My Purchases', href: '/buyer/purchases' },
      { key: 'downloads', label: 'My Downloads', href: '/buyer/downloads' },
      { key: 'market-transactions', label: 'Transactions', href: '/buyer/transactions' },
      { key: 'market-messages', label: 'Messages', href: '/buyer/messages' },
    ],
  },
  {
    key: 'seller',
    label: 'Sell on AmpliVerify',
    sellerOnly: true,
    items: [
      { key: 'seller-dashboard', label: 'Seller Dashboard', href: '/seller', exact: true },
      { key: 'seller-profile', label: 'Seller Profile', href: '/seller/profile' },
      { key: 'verification', label: 'Verification', href: '/seller/verification' },
      { key: 'market-listings', label: 'My Listings', href: '/seller/listings', exact: true },
      { key: 'market-sell', label: 'Create Listing', href: '/seller/listings/new' },
      { key: 'seller-inquiries', label: 'Received Inquiries', href: '/seller/inquiries' },
      { key: 'offers', label: 'Offers & Negotiations', href: '/seller/offers' },
      { key: 'market-transactions', label: 'Seller Transactions', href: '/seller/transactions' },
      { key: 'fin-payouts', label: 'Payouts & Earnings', href: '/seller/payouts' },
    ],
  },
  {
    key: 'buyer-account',
    label: 'Account',
    items: [
      {
        key: 'settings',
        label: 'Settings',
        href: '/buyer/settings',
        children: [
          { label: 'My Profile', href: '/buyer/settings/profile' },
          { label: 'Security & Password', href: '/buyer/settings/security' },
          { label: 'Notifications', href: '/buyer/settings/notifications' },
          { label: 'Privacy Preferences', href: '/buyer/settings/privacy' },
        ],
      },
      { key: 'support', label: 'Support', href: '/buyer/support' },
    ],
  },
];

export const APP_NAV: NavItem[] = APP_NAV_GROUPS.flatMap((g) => g.items);

/** Breadcrumb trail for user-app secondary pages: Home › section › page. */
export function appCrumbs(...trail: { label: string; href?: string }[]) {
  return [{ label: 'Dashboard', href: '/app/dashboard', home: true }, ...trail];
}

/**
 * Super Admin navigation: the 13 locked groups of the V2 Super Admin
 * (Super Admin V12 package, Master Implementation Guide section 3). Each item
 * opens a live, API-backed screen; the website value calculator settings sit
 * under AI & API Administration.
 */
export type AdminNavGroup = { key: string; label: string; href?: string; items?: { key: string; label: string; href: string }[] };

export const ADMIN_NAV: AdminNavGroup[] = [
  {
    key: 'command',
    label: 'Command Center',
    items: [
      { key: 'overview', label: 'Executive Overview', href: '/admin' },
      { key: 'business-performance', label: 'Business Performance', href: '/admin/performance' },
      { key: 'approvals', label: 'Unified Approval Center', href: '/admin/approvals' },
      { key: 'alerts', label: 'Alerts & Operations', href: '/admin/health' },
    ],
  },
  {
    key: 'revenue-group',
    label: 'Revenue & Financial Management',
    items: [
      { key: 'revenue', label: 'Revenue Overview', href: '/admin/revenue' },
      { key: 'revenue-subscriptions', label: 'Subscription Revenue', href: '/admin/revenue/subscriptions' },
      { key: 'revenue-credits', label: 'Credit Sales Revenue', href: '/admin/revenue/credits' },
      { key: 'revenue-marketplace', label: 'Marketplace Revenue & GMV', href: '/admin/revenue/marketplace' },
      { key: 'revenue-liabilities', label: 'Vendor Earnings & Liabilities', href: '/admin/revenue/liabilities' },
      { key: 'revenue-reports', label: 'Financial Reports & Exports', href: '/admin/revenue/reports' },
      { key: 'revenue-reconciliation-runs', label: 'Financial Reconciliation', href: '/admin/revenue/reconciliation?tab=runs' },
      { key: 'revenue-reconciliation', label: 'Unified Reconciliation Center', href: '/admin/revenue/reconciliation' },
      { key: 'revenue-commission', label: 'Platform Commission Revenue', href: '/admin/revenue/commission' },
      { key: 'revenue-payable', label: 'Outstanding Payout Liabilities', href: '/admin/revenue/liabilities?tab=payable' },
      { key: 'margin', label: 'Operating Costs & Profitability', href: '/admin/billing/margin' },
    ],
  },
  {
    key: 'customers-group',
    label: 'Customer & Marketplace Users',
    items: [
      { key: 'users', label: 'All Registered Customers', href: '/admin/users' },
      { key: 'customer-360', label: 'Customer 360° Profile', href: '/admin/customers' },
      { key: 'subscribers', label: 'Subscribers', href: '/admin/subscriptions' },
      { key: 'sellers', label: 'Marketplace Sellers', href: '/admin/marketplace/sellers' },
      { key: 'buyers', label: 'Marketplace Buyers', href: '/admin/customers/buyers' },
      { key: 'moderation', label: 'Customer Warnings & Restrictions', href: '/admin/moderation' },
      { key: 'restricted', label: 'Suspended / Banned Accounts', href: '/admin/moderation/restricted' },
      { key: 'data-requests', label: 'Customer Activity & Data Requests', href: '/admin/customers/data-requests' },
    ],
  },
  {
    key: 'access-group',
    label: 'Administration & Access Control',
    items: [
      { key: 'admins', label: 'Administrators', href: '/admin/admins' },
      { key: 'sub-admins', label: 'Sub-Administrators', href: '/admin/sub-admins' },
      { key: 'super-admin', label: 'Super Administrator', href: '/admin/super-admin' },
      { key: 'admin-invitations', label: 'Administrator Invitations', href: '/admin/admins/invitations' },
      { key: 'admin-detail', label: 'Administrator Profile', href: '/admin/admins/detail' },
      { key: 'roles', label: 'Roles & Permissions', href: '/admin/roles' },
      { key: 'access', label: 'Access Assignments', href: '/admin/access' },
      { key: 'activity', label: 'Admin Activity Logs', href: '/admin/activity' },
      { key: 'security', label: 'Admin Sessions & Devices', href: '/admin/security' },
      { key: 'settings-security', label: 'Admin Security & MFA', href: '/admin/settings/security' },
    ],
  },
  {
    key: 'marketplace-group',
    label: 'Marketplace Management',
    items: [
      { key: 'marketplace-overview', label: 'Marketplace Overview', href: '/admin/marketplace' },
      { key: 'marketplace-verification', label: 'Seller Verification & Connect', href: '/admin/marketplace/verification' },
      { key: 'marketplace-sellers', label: 'Seller Applications', href: '/admin/marketplace/sellers' },
      { key: 'marketplace-review', label: 'Listing Review & Moderation', href: '/admin/marketplace/listings' },
      { key: 'marketplace-transactions', label: 'Orders, Transactions & Disputes', href: '/admin/marketplace/transactions' },
      { key: 'marketplace-ledger', label: 'Vendor Earnings Ledger', href: '/admin/marketplace/ledger' },
      { key: 'marketplace-payout-approvals', label: 'Vendor Payout Approvals', href: '/admin/marketplace/payouts?status=REQUESTED' },
      { key: 'marketplace-payouts', label: 'Commissions & Payouts', href: '/admin/marketplace/payouts' },
      { key: 'marketplace-commission', label: 'Commission & Payout Policy', href: '/admin/marketplace/commission' },
      { key: 'marketplace-commission-system', label: 'System / Platform Commission', href: '/admin/marketplace/commission?tab=GLOBAL' },
      { key: 'marketplace-commission-category', label: 'Category Commission Rates', href: '/admin/marketplace/commission?tab=CATEGORY' },
      { key: 'marketplace-commission-product', label: 'Product Commission Overrides', href: '/admin/marketplace/commission?tab=PRODUCT' },
      { key: 'marketplace-commission-calculator', label: 'Commission Calculator', href: '/admin/marketplace/commission/calculator' },
      { key: 'marketplace-payout-management', label: 'Vendor Payout Management', href: '/admin/marketplace/payouts?status=ALL' },
      { key: 'marketplace-settings', label: 'Marketplace Settings', href: '/admin/marketplace/settings' },
    ],
  },
  {
    key: 'partners-group',
    label: 'Partnerships & Affiliates',
    items: [
      { key: 'partners', label: 'Partnership Overview', href: '/admin/partners' },
      { key: 'partners-directory', label: 'Partner & Affiliate Directory', href: '/admin/partners/directory' },
      { key: 'partners-applications', label: 'Partner Applications', href: '/admin/partners/directory?tab=APPLIED' },
      { key: 'partners-agreements', label: 'Partner Agreements', href: '/admin/partners/directory?tab=agreements' },
      { key: 'partners-programs', label: 'Referral Commission Rules', href: '/admin/partners/programs' },
      { key: 'partners-earnings', label: 'Affiliate & Partner Earnings', href: '/admin/partners/earnings' },
      { key: 'partners-payouts', label: 'Commission Payout Requests', href: '/admin/partners/payouts' },
      { key: 'partners-payout-approvals', label: 'Commission Payout Approvals', href: '/admin/partners/payouts?tab=approvals' },
      { key: 'partners-history', label: 'Payout History & Reversals', href: '/admin/partners/earnings?tab=history' },
      { key: 'partners-reports', label: 'Partner Performance Reports', href: '/admin/partners/reports' },
    ],
  },
  {
    key: 'billing-group',
    label: 'Billing & Credits',
    items: [
      { key: 'plans', label: 'Plans & Pricing', href: '/admin/plans' },
      { key: 'entitlements', label: 'Plan Features & Entitlements', href: '/admin/entitlements' },
      { key: 'subscriptions', label: 'Subscriptions', href: '/admin/subscriptions' },
      { key: 'invoices', label: 'Billing & Invoices', href: '/admin/billing' },
      { key: 'credit-settings', label: 'Credit Settings', href: '/admin/settings/billing' },
      { key: 'credits-bulk', label: 'Individual & Bulk Credit Assignment', href: '/admin/credits/bulk' },
      { key: 'credits', label: 'Credits & Adjustments', href: '/admin/credits' },
      { key: 'credits-approvals', label: 'Credit Approvals', href: '/admin/credits?tab=pending' },
      { key: 'credits-transactions', label: 'Credit Transactions', href: '/admin/revenue/credits' },
    ],
  },
  {
    key: 'content-group',
    label: 'Content Management',
    items: [
      { key: 'content', label: 'Content Overview', href: '/admin/content' },
      { key: 'content-revisions', label: 'Content Review & Scheduling', href: '/admin/content/revisions' },
      { key: 'blog', label: 'Blog Posts', href: '/admin/blog' },
      { key: 'resources', label: 'Guides', href: '/admin/resources' },
      { key: 'help', label: 'Help Center', href: '/admin/help' },
      { key: 'case-studies', label: 'Case Studies', href: '/admin/case-studies' },
      { key: 'videos', label: 'Videos', href: '/admin/videos' },
      { key: 'events', label: 'Webinars & Events', href: '/admin/events' },
      { key: 'careers', label: 'Careers & Job Openings', href: '/admin/careers' },
      { key: 'applications', label: 'Job Applications', href: '/admin/careers/applications' },
      { key: 'public-pages', label: 'Page Settings & SEO', href: '/admin/public-pages' },
      { key: 'legal', label: 'Legal Pages', href: '/admin/legal' },
      { key: 'categories', label: 'Categories & Tags', href: '/admin/categories' },
      { key: 'authors', label: 'Authors', href: '/admin/authors' },
      { key: 'comments', label: 'Comments', href: '/admin/comments' },
      { key: 'newsletter', label: 'Newsletter', href: '/admin/newsletter' },
      { key: 'media', label: 'Media Library', href: '/admin/media' },
      { key: 'content-trash', label: 'Trash & Recovery', href: '/admin/content/trash' },
    ],
  },
  {
    key: 'comms-group',
    label: 'Communications Center',
    items: [
      { key: 'chat-inbox', label: 'Live Chat', href: '/admin/comms' },
      { key: 'direct-messages', label: 'Direct Messages', href: '/admin/comms/direct' },
      { key: 'campaigns', label: 'Email Campaigns', href: '/admin/comms/campaigns' },
      { key: 'announcements', label: 'Announcements', href: '/admin/comms/announcements' },
      { key: 'communication-templates', label: 'Templates', href: '/admin/comms/templates' },
      { key: 'delivery-report', label: 'Delivery Reports', href: '/admin/comms/delivery' },
      { key: 'communications-settings', label: 'Communications Settings', href: '/admin/comms/settings' },
    ],
  },
  {
    key: 'support-group',
    label: 'Support & Disputes',
    items: [
      { key: 'support', label: 'Support Tickets', href: '/admin/support' },
      { key: 'complaints', label: 'Customer Complaints', href: '/admin/support/complaints' },
      { key: 'billing-disputes', label: 'Billing Disputes', href: '/admin/support/disputes' },
      { key: 'marketplace-disputes', label: 'Marketplace Disputes', href: '/admin/support/disputes/marketplace' },
      { key: 'contact', label: 'Contact Messages', href: '/admin/support/contact' },
      { key: 'appeals', label: 'Moderation Appeals', href: '/admin/moderation/appeals' },
    ],
  },
  {
    key: 'growth-group',
    label: 'Marketing & Growth',
    items: [
      { key: 'growth', label: 'Marketing Overview', href: '/admin/growth' },
      { key: 'growth-promos', label: 'Promo Codes & Offers', href: '/admin/growth/promos' },
      { key: 'growth-referrals', label: 'Referral & Affiliate Programs', href: '/admin/partners/programs' },
      { key: 'growth-conversion', label: 'Traffic & Conversion Analytics', href: '/admin/growth/conversion' },
      { key: 'growth-announcements', label: 'Customer Announcements', href: '/admin/comms/announcements' },
    ],
  },
  {
    key: 'ai-group',
    label: 'AI & API Administration',
    items: [
      { key: 'usage', label: 'API Usage & Costs', href: '/admin/usage' },
      { key: 'usage-features', label: 'Feature Consumption', href: '/admin/usage?tab=module' },
      { key: 'usage-openai', label: 'OpenAI Service Usage', href: '/admin/usage/providers/openai' },
      { key: 'usage-dataforseo', label: 'DataForSEO Usage', href: '/admin/usage/providers/dataforseo' },
      { key: 'usage-google', label: 'Google API Usage', href: '/admin/usage/providers/google' },
      { key: 'credit-costs', label: 'Feature Credit Costs', href: '/admin/settings/billing' },
      { key: 'api-health', label: 'API Health', href: '/admin/usage/health' },
      { key: 'budgets', label: 'Provider Spending Caps', href: '/admin/ops/budgets' },
      { key: 'valuation-engine', label: 'Valuation Engine Settings', href: '/admin/valuation' },
      { key: 'valuation-calculator', label: 'Valuation Calculator Settings', href: '/admin/valuation/calculator' },
      { key: 'valuation-sources', label: 'Valuation Data Sources', href: '/admin/valuation/sources' },
      { key: 'valuation-limits', label: 'Valuation Usage & Limits', href: '/admin/valuation/limits' },
      { key: 'valuation-templates', label: 'Valuation Report Templates', href: '/admin/valuation/templates' },
      { key: 'valuation-history', label: 'Valuation History', href: '/admin/valuation/history' },
    ],
  },
  {
    key: 'ops-group',
    label: 'System Operations & Security',
    items: [
      { key: 'health', label: 'System Health', href: '/admin/health' },
      { key: 'webhooks', label: 'Webhook Diagnostics', href: '/admin/health/webhooks' },
      { key: 'fraud', label: 'Fraud & Abuse', href: '/admin/ops/fraud' },
      { key: 'backups', label: 'Backups & Recovery', href: '/admin/ops/backups' },
      { key: 'flags', label: 'Feature Flags', href: '/admin/flags' },
      { key: 'audit', label: 'Audit Logs', href: '/admin/audit-logs' },
      { key: 'modules', label: 'Module Controls', href: '/admin/modules' },
    ],
  },
  {
    key: 'settings-group',
    label: 'Settings & Integrations',
    items: [
      { key: 'settings', label: 'General Platform Settings', href: '/admin/settings' },
      { key: 'storage-settings', label: 'IONOS Object Storage', href: '/admin/settings/storage' },
      { key: 'integrations', label: 'External Integrations', href: '/admin/settings/integrations' },
      { key: 'settings-notifications', label: 'Notification Settings', href: '/admin/settings/notifications' },
      { key: 'settings-security-policy', label: 'Security Policy', href: '/admin/settings/security' },
      { key: 'settings-appearance', label: 'Appearance', href: '/admin/settings/appearance' },
      { key: 'policies', label: 'Privacy & Legal Policies', href: '/admin/legal' },
    ],
  },
];
