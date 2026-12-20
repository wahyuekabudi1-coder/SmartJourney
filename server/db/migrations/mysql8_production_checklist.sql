-- ==============================================================================
-- SMART JOURNEY — MYSQL 8.0 PRODUCTION MIGRATION CHECKLIST (MANUAL REVIEW ONLY)
-- DO NOT AUTO-EXECUTE AGAINST PRODUCTION WITHOUT BACKUP & REVIEW.
-- ==============================================================================
-- Tujuan: Memastikan tabel, kolom, view, dan index baru dari Admin Dashboard
-- Overhaul & Dynamic Pricing Engine tersedia di MySQL 8 produksi sebelum deploy
-- ke Vercel (karena DB_AUTO_MIGRATE dinonaktifkan default pada Vercel Production).
--
-- Semua statement di bawah bersifat ADDITIVE / NON-DESTRUCTIVE (tidak menghapus
-- atau mengubah data produksi yang sudah ada).
-- ==============================================================================

-- 1. Universal Service Pricing Configurations (6 Layanan)
-- Dampak: Membuat tabel baru saja; tidak memengaruhi tabel booking/tour lama.
CREATE TABLE IF NOT EXISTS service_pricing_configs (
  id VARCHAR(128) PRIMARY KEY,
  service_type VARCHAR(64) NOT NULL,
  service_id VARCHAR(128) NOT NULL,
  service_name VARCHAR(255),
  pricing_config TEXT NOT NULL,
  updated_at VARCHAR(64)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Index lookup untuk service_pricing_configs
-- Jalankan hanya jika index idx_service_pricing_lookup belum ada di INFORMATION_SCHEMA.STATISTICS:
-- CREATE INDEX idx_service_pricing_lookup ON service_pricing_configs (service_type, service_id);

-- 3. Kolom pricing_config pada tabel tours & share_tours (jika belum ada)
-- Periksa terlebih dahulu dengan:
--   SELECT TABLE_NAME, COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
--   WHERE TABLE_SCHEMA = DATABASE() AND COLUMN_NAME = 'pricing_config';
-- Jika belum ada:
--   ALTER TABLE tours ADD COLUMN pricing_config TEXT NULL;
--   ALTER TABLE share_tours ADD COLUMN pricing_config TEXT NULL;

-- 4. Canonical Views Event & Gathering (Perbaikan sintaks MySQL 8: gunakan CREATE OR REPLACE VIEW)
-- Catatan: MySQL 8 TIDAK mendukung "CREATE VIEW IF NOT EXISTS".
-- Dampak: Hanya membuat/memperbarui view alias read-only ke tabel event_gathering_*.
CREATE OR REPLACE VIEW gathering_packages AS SELECT * FROM event_gathering_packages;
CREATE OR REPLACE VIEW gathering_requests AS SELECT * FROM event_gathering_requests;
CREATE OR REPLACE VIEW gathering_quotations AS SELECT * FROM event_gathering_quotations;
CREATE OR REPLACE VIEW gathering_quotation_versions AS SELECT * FROM event_gathering_quotation_versions;

-- 5. Verifikasi indeks penting untuk performa serverless (periksa via INFORMATION_SCHEMA.STATISTICS):
--   - admin_sessions (PRIMARY KEY token, pertimbangkan index expires_at untuk pruning cepat)
--   - bookings (idx_bookings_code, idx_bookings_intent, idx_bookings_status, idx_bookings_payment_status)
--   - payments (idx_payments_order, idx_payments_booking)
--   - service_pricing_configs (idx_service_pricing_lookup)
