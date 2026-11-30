-- Private archive for generated videos. Access is issued only by authenticated server functions.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('studio-generated-videos', 'studio-generated-videos', false, 209715200, array['video/mp4'])
on conflict (id) do update
set public = false,
    file_size_limit = 209715200,
    allowed_mime_types = array['video/mp4'];
