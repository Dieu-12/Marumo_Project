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
    THROW 52700, N'Chọn database MARUMO trước khi chạy migration.', 1;
IF OBJECT_ID(N'dbo.permissions',N'U') IS NULL
    THROW 52700, N'Database chưa có schema MARUMO.', 1;
IF OBJECT_ID(N'dbo.promotion_codes',N'U') IS NULL
    THROW 52700, N'Database chưa có promotion_codes. Chạy migration 20261123_fnb_booking.sql trước khi chạy migration này.', 1;
BEGIN TRANSACTION;
GO
IF COL_LENGTH(N'dbo.promotion_codes', N'display_title') IS NULL
    ALTER TABLE dbo.promotion_codes ADD display_title NVARCHAR(150) NOT NULL
        CONSTRAINT DF_promotion_codes_display_title DEFAULT N'';
GO
IF COL_LENGTH(N'dbo.promotion_codes', N'display_description') IS NULL
    ALTER TABLE dbo.promotion_codes ADD display_description NVARCHAR(1000) NULL;
GO
IF COL_LENGTH(N'dbo.promotion_codes', N'display_image_url') IS NULL
    ALTER TABLE dbo.promotion_codes ADD display_image_url NVARCHAR(500) NULL;
GO
INSERT INTO dbo.permissions (permission_code, permission_name, resource, action)
SELECT v.permission_code, v.permission_name, v.resource, v.action
FROM (VALUES
    ('promotion.view',   N'Xem khuyến mãi',      'promotion', 'view'),
    ('promotion.create', N'Tạo khuyến mãi',      'promotion', 'create'),
    ('promotion.update', N'Cập nhật khuyến mãi', 'promotion', 'update')
) AS v(permission_code, permission_name, resource, action)
WHERE NOT EXISTS (
    SELECT 1 FROM dbo.permissions p WHERE p.permission_code = v.permission_code
);
GO
INSERT INTO dbo.role_permissions (role_id, permission_id)
SELECT r.role_id, p.permission_id
FROM dbo.roles r
JOIN dbo.permissions p ON p.permission_code IN (N'promotion.view', N'promotion.create', N'promotion.update')
WHERE r.role_code IN (N'ADMIN', N'MANAGER')
  AND (r.role_code = N'ADMIN' OR p.permission_code = N'promotion.view')
  AND NOT EXISTS (
    SELECT 1 FROM dbo.role_permissions rp
    WHERE rp.role_id = r.role_id AND rp.permission_id = p.permission_id
);
GO
COMMIT TRANSACTION;
GO
