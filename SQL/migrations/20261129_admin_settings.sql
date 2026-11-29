:ON ERROR EXIT
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_PADDING ON;
SET ANSI_WARNINGS ON;
SET ARITHABORT ON;
SET CONCAT_NULL_YIELDS_NULL ON;
SET NUMERIC_ROUNDABORT OFF;
SET XACT_ABORT ON;
GO
IF DB_NAME() IN (N'master',N'model',N'msdb',N'tempdb')
    THROW 52800, N'Chọn database MARUMO trước khi chạy migration.', 1;
IF OBJECT_ID(N'dbo.permissions',N'U') IS NULL OR OBJECT_ID(N'dbo.role_permissions',N'U') IS NULL
    THROW 52800, N'Database chưa có schema MARUMO.', 1;
BEGIN TRANSACTION;
GO
INSERT INTO dbo.permissions (permission_code, permission_name, resource, action)
SELECT v.permission_code, v.permission_name, v.resource, v.action
FROM (VALUES
    ('setting.view',   N'Xem cài đặt',      'setting', 'view'),
    ('setting.update', N'Cập nhật cài đặt', 'setting', 'update')
) AS v(permission_code, permission_name, resource, action)
WHERE NOT EXISTS (
    SELECT 1 FROM dbo.permissions p WHERE p.permission_code = v.permission_code
);
GO
INSERT INTO dbo.role_permissions (role_id, permission_id)
SELECT r.role_id, p.permission_id
FROM dbo.roles r
JOIN dbo.permissions p ON p.permission_code IN (N'setting.view', N'setting.update')
WHERE r.role_code = N'ADMIN' AND r.scope_type = N'GLOBAL'
  AND NOT EXISTS (
    SELECT 1 FROM dbo.role_permissions rp
    WHERE rp.role_id = r.role_id AND rp.permission_id = p.permission_id
);
GO
COMMIT TRANSACTION;
GO
