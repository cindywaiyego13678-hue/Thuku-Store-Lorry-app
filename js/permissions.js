/* ------------------------------------------------------------------
   permissions.js — per-person access switches
   Load this AFTER js/supabase-config.js on every page that uses can().

   Admins always have everything. For everyone else a switch is read from
   staff.permissions (set on the Staff page → Permissions). A switch that was
   never set falls back to the role default below, which matches how the app
   behaved before switches existed.

   KEEP THE DEFAULTS IN SYNC with default_perms() in staff_permissions.sql.
------------------------------------------------------------------- */
const PERMISSIONS = [
  { key: 'view_profit',      label: 'See Profit Report & weekly profit',            hint: 'Lorry Profit Report card and the weekly expenses / net profit list' },
  { key: 'add_expenses',     label: 'Add expenses',                                  hint: 'Fuel, wages, maintenance…' },
  { key: 'add_past_sales',   label: 'Add past lorry sales (back-dated)',             hint: '"Add Past Lorry Sale" card' },
  { key: 'add_past_records', label: 'Add past customer records',                     hint: '"+ Add Past Record" in Customer Accounts' },
  { key: 'edit_entries',     label: 'Edit / fix amounts and dates',                  hint: 'Fix a day, edit a payment or order, edit a sale' },
  { key: 'delete_entries',   label: 'Delete entries',                                hint: 'Customer entries, expenses and sales' },
  { key: 'switch_method',    label: 'Switch payments between Cash and M-Pesa',       hint: 'Payments panel — tick and switch' },
  { key: 'manage_customers', label: "Edit customers' name, phone, location, notes",  hint: '✏️ Edit on a customer account' }
];

const ROLE_DEFAULTS = {
  store_staff:  { view_profit: true, add_expenses: true, add_past_sales: true,  add_past_records: true, edit_entries: false, delete_entries: false, switch_method: false, manage_customers: false },
  lorry_seller: { view_profit: true, add_expenses: true, add_past_sales: false, add_past_records: true, edit_entries: false, delete_entries: false, switch_method: false, manage_customers: false }
};

// The switches a given role starts with (admin = all on)
function roleDefaults(role) {
  if (role === 'admin') return Object.fromEntries(PERMISSIONS.map(p => [p.key, true]));
  return Object.assign(Object.fromEntries(PERMISSIONS.map(p => [p.key, false])), ROLE_DEFAULTS[role] || {});
}

// can('delete_entries')  → does the logged-in person have this switch on?
// can('delete_entries', someStaffRow) → same, for another staff row (Staff page)
function can(key, staff) {
  if (!staff) { try { staff = currentStaff; } catch (e) { staff = null; } }
  if (!staff) return false;
  if (staff.role === 'admin') return true;
  const own = (staff.permissions && typeof staff.permissions === 'object') ? staff.permissions : {};
  if (Object.prototype.hasOwnProperty.call(own, key)) return own[key] === true;
  return roleDefaults(staff.role)[key] === true;
}
