/**
 * Integrata Documents' permission catalogue (STANDARD.md §2.6) — one list for the server (enforcement) and the
 * screens (what to show), through the kit's definePermissions.
 */
import { definePermissions } from '@integrata/server-kit';

export const permissions = definePermissions({
  groups: [
    {
      name: 'Documents',
      items: [
        { code: 'documents.view', label: 'See folders and documents, open and download' },
        { code: 'documents.upload', label: 'Add documents and new versions', requires: ['documents.view'] },
        { code: 'documents.edit', label: 'Rename, move, change type, link and unlink records', requires: ['documents.view'] },
        { code: 'documents.delete', label: 'Delete documents (with a reason)', requires: ['documents.view'] },
        { code: 'documents.restore', label: 'Restore deleted documents', requires: ['documents.view'] },
        { code: 'folders.manage', label: 'Create, rename, move and delete folders; set folder access', requires: ['documents.view'] },
        { code: 'holds.manage', label: 'Place and lift legal holds', requires: ['documents.view'], feature: 'legalHolds' },
      ],
    },
    {
      name: 'Reports and audit',
      items: [
        { code: 'reports.view', label: 'Storage use and activity reports' },
        { code: 'audit.view', label: 'The audit log' },
      ],
    },
    {
      name: 'Administration',
      items: [
        { code: 'admin.users', label: 'Invite people, change their roles, switch them off' },
        { code: 'admin.roles', label: 'Create and change roles' },
        { code: 'admin.integrations', label: 'Connected products (API keys) and webhooks' },
        { code: 'admin.workspace', label: 'Workspace details, sign-in rules, document types and retention' },
        { code: 'billing.manage', label: 'Plan and billing' },
      ],
    },
  ],
  roles: [
    { key: 'ADMINISTRATOR', name: 'Administrator', description: 'Everything, including Administration. Always sees every folder.', permissions: 'all', locked: true },
    { key: 'DOCUMENT_MANAGER', name: 'Document manager', description: 'Manages folders and documents.', permissions: ['documents.view', 'documents.upload', 'documents.edit', 'documents.delete', 'documents.restore', 'folders.manage', 'reports.view'] },
    { key: 'CONTRIBUTOR', name: 'Contributor', description: 'Adds and changes documents.', permissions: ['documents.view', 'documents.upload', 'documents.edit'] },
    { key: 'VIEWER', name: 'Viewer', description: 'Opens documents.', permissions: ['documents.view'] },
    { key: 'AUDITOR', name: 'Auditor', description: 'Read-only, with reports and the audit log.', permissions: ['documents.view', 'reports.view', 'audit.view'], feature: 'auditorRole' },
  ],
});

export type Permission = (typeof permissions.codes)[number];
