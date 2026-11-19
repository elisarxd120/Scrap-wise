# Scrap-Wise Update Report

**Reporting period:** November 4–19, 2026

This report compiles the work recorded in the November 4 session report, project documentation, repository changes, and the latest workspace updates.

## Summary

During this period, Scrap-Wise received updates across Kitchen, Admin, and POS workflows. The work included kitchen waste and processing tools, admin management and reporting features, improvements to the POS menu and receipts, and a new employee attendance kiosk connected to Admin Attendance.

## Updates

### November 4 — Kitchen tools and Supabase migration guide

- Added Kitchen Staff pages for waste loading, processing status, alerts, and the in-app user guide.
- Added server APIs for recording waste readings, updating processing status, and viewing and marking alerts as read.
- Added waste-capacity alerts and audit logging for waste and processing changes.
- Documented a recommended Supabase architecture and migration approach. This is a guide; the application continues to use its existing Express session, bcrypt, and SQLite setup.
- Recorded in [reportupdate1104.md](./reportupdate1104.md) and [kitchen update.md](./kitchen%20update.md).

### November 9 — Admin dashboard, management, and reporting

- Refined the shared Admin navigation, dashboard, and inventory screens.
- Added or documented Admin user management, including registration review, role and account-status controls, and administrator password resets with a forced password-change step.
- Added settings and IoT device management, including waste capacity thresholds, device API keys, and waste-reading ingestion.
- Added waste analytics and validated reports with CSV export.
- Continued to use Admin authorization and audit logging for protected management actions.
- Details are in [admin update.md](./admin%20update.md).

### November 17 — Kitchen and inventory refinements

- Updated Kitchen inventory and guide pages, with related navigation and styling refinements.
- Refined Admin inventory presentation and controls.

### November 18–19 — POS and attendance updates

**POS**

- Improved menu item validation and category handling.
- Added or refined menu add/edit/delete workflows, item availability, dine-in table numbers, discounts, service charges, and receipt presentation.
- Updated the POS branding and receipt layout.
- Added selectable **4 × 4** and **5 × 5** menu layouts, saved in the browser, with pagination for 16 or 25 items per page.
- Added menu sorting by name **A–Z** and **Z–A**.
- Reduced menu text and columns at tablet widths to improve responsiveness.

**Attendance**

- Added a public attendance kiosk where employees enter an employee ID and choose Time In or Time Out.
- Connected kiosk time records to the Admin Attendance data.
- Updated Admin Attendance to show active employees as present or absent for the selected date and to let admins record attendance for employees without a record.
- Removed employee sample-data seeding and added a one-time cleanup for the seeded employee records and their linked test attendance and payroll records.
- Added an Employee Attendance link below Register on the login page, and a Back button in the kiosk flow.

**Dashboard**

- Added a Daily Order Trends option covering the last 30 days, alongside the existing weekly and monthly periods.

## Validation notes

- Workspace diagnostics reported no errors for the latest POS, attendance, and dashboard changes.
- The project has no configured automated test suite. Runtime tests for the latest changes were not run in this environment.

## Related documentation

- [November 4 session report](./reportupdate1104.md)
- [Admin update](./admin%20update.md)
- [Kitchen update](./kitchen%20update.md)
- [POS update](./pos%20update.md)
