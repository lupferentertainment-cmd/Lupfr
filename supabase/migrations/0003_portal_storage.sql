-- LUPFR Client Portal — private Storage bucket for client documents.
-- Layout: client-docs/{client_id}/{agreement|shared}/<file>
-- Internal docs (venue/vendor/talent contracts, quotes) are NEVER uploaded here.
--
-- Intentionally NO policies on storage.objects for this bucket: anon/authenticated
-- cannot list, read or write it. All access goes through server code (service role)
-- after a membership/admin check, and downloads use short-lived signed URLs.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'client-docs',
  'client-docs',
  false,
  26214400,  -- 25 MiB
  array[
    'application/pdf',
    'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif',
    'text/plain', 'text/csv',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ]
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
