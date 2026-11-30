-- Private storage for temporary image-to-video source images.
-- Netlify service-role functions issue narrowly scoped signed upload/read URLs.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('studio-video-inputs', 'studio-video-inputs', false, 15728640, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update
set public = false,
    file_size_limit = 15728640,
    allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp'];
