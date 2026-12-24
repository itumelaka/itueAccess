# Rollout security hardening (Disember 2026)

Ikut turutan ini.

1. **Backup** database: `scripts/backup-database.ps1`.
2. **Supabase:** jalankan `supabase/migrations/20261224100000_security_hardening.sql` sekali dalam SQL Editor (atau `supabase db push`). Aplikasi lama terus berfungsi selepas migration.
3. **Apps Script:** paste `google-apps-script/itu-eaccess-archive-webhook.gs`, kemudian Deploy > Manage deployments > edit > New version, dengan Description `Security hardening 2026-12`. URL kekal. Skrip baharu menerima aplikasi lama dan baharu.
4. **Aplikasi:** merge PR ke `main`, tunggu build Cloudflare.
5. **Smoke test:**
   - `/api/health` pulangkan 200.
   - Login Google berjaya.
   - Scan User QR: masuk, kemudian keluar. Dua baris sahaja dalam Sheet.
   - `/guest`: daftar masuk, refresh (butang keluar masih ada), daftar keluar.
   - Admin > Users: tukar kategori seorang pengguna, kemudian semak `audit_logs`.

## Rollback

- Aplikasi: rollback deployment dalam Cloudflare. Migration boleh dikekalkan.
- Apps Script: pilih versi terdahulu dalam Manage deployments **hanya** jika perlu; aplikasi baharu masih serasi dengannya.
- Jika trigger audit menyebabkan masalah:

```sql
drop trigger if exists audit_profiles_change on public.profiles;
drop trigger if exists audit_locations_change on public.locations;
drop trigger if exists audit_guest_visit_insert on public.visits;
drop trigger if exists audit_guest_visit_checkout on public.visits;
```

## Selepas stabil

Buang sokongan `?secret=` daripada Apps Script dan `apps-script-webhook.ts`, kemudian tukar secret pada kedua-dua tempat.
