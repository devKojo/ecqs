# AWS S3 Integration — Replication Guide

A complete, self-contained description of how AWS S3 image storage is wired
into this Laravel 13 + Inertia v3 + Vue 3 app, written so the same
integration can be rebuilt in another project. Every code path below exists
in this repo; file paths are given so you can diff against the original.

The model is **server-proxied upload + stored public URL**. The browser
POSTs a file to a small Laravel endpoint, the server forwards it to S3 under
a UUID filename, and returns the object's public URL as JSON. The frontend
drops that URL into a plain `image_url` string column on the owning record.

There is **no presigned-URL flow, no media table, no polymorphic
attachments, and no delete path** — the only three S3 operations the app
ever performs are `putFileAs`, `url`, and `files`. That simplicity is the
main thing worth copying.

```
Browser (Vue)                Laravel                        S3
  file input / drag-drop
      │
      ├─ POST multipart ────► UploadXImageRequest (validate)
      │                              │
      │                              ├─ Storage::disk('s3')
      │                              │     ->putFileAs('<dir>', $file, uuid.ext)  ──► s3://bucket/<root>/<dir>/uuid.ext
      │                              │
      │◄──── { "url": … } ───────────┴─ Storage::disk('s3')->url($path)
      │
      └─ form.image_url = url  ──► normal entity save ──► DB `image_url` varchar
                                                              │
  <img :src="image_url">  ◄──── public GET from the bucket ◄───┘
```

---

## 1. Moving parts

| Piece | This repo | Role |
|---|---|---|
| Package | `league/flysystem-aws-s3-v3` (`^3.35`) | Flysystem S3 adapter — the only dependency needed |
| Disk config | `config/filesystems.php` (`s3` block) | Credentials, bucket, key prefix, HTTP timeouts, retries |
| Upload endpoints | `app/Http/Controllers/Admin/{Property,Room,Facility,Content,Region,Service}ImageController.php` | Six near-identical `store()` actions, one per entity type |
| Validation | `app/Http/Requests/Admin/Upload*ImageRequest.php` | Type/size rules + the `image.uploaded` message override |
| Routes | `routes/admin.php` | `POST …/images` per entity, role-gated + `throttle:20,1` |
| Media library | `app/Http/Controllers/Admin/ImageGalleryController.php` | Lists existing bucket objects, labelled from DB records |
| Upload UI | `resources/js/pages/admin/**/Form.vue`, `admin/contents/Index.vue` | Drag-drop / file-picker uploader using `useHttp` |
| Reuse UI | `resources/js/components/GalleryImageModal.vue` | "Choose an existing image" picker over the media library |
| Rich text | `resources/js/components/RichTextEditor.vue` | Inline image insertion into TipTap, same upload endpoint |
| Persistence | `image_url` column on `regions`, `properties`, `rooms`, `contents`, `services`, `facilities` | Stores the returned URL as a plain string |

---

## 2. Configuration

### Composer

```bash
composer require league/flysystem-aws-s3-v3:"^3.35"
```

That is the whole dependency list. Laravel's `Storage` facade plus the `s3`
driver do everything else; the AWS SDK arrives transitively.

### `config/filesystems.php`

```php
's3' => [
    'driver' => 's3',
    'key' => env('AWS_ACCESS_KEY_ID'),
    'secret' => env('AWS_SECRET_ACCESS_KEY'),
    'region' => env('AWS_DEFAULT_REGION'),
    'bucket' => env('AWS_BUCKET'),
    'root' => env('AWS_ROOT'),
    'url' => env('AWS_URL'),
    'endpoint' => env('AWS_ENDPOINT'),
    'use_path_style_endpoint' => env('AWS_USE_PATH_STYLE_ENDPOINT', false),
    // Without explicit timeouts, a stalled connection to S3 hangs until PHP's
    // max_execution_time kills the whole request with an uncatchable fatal
    // error (bypasses 'throw' => false entirely). These bound each attempt so
    // a real network failure surfaces as a catchable exception instead.
    'http' => [
        'connect_timeout' => 5,
        'timeout' => 20,
    ],
    // Bounds worst-case total request time to roughly 2 * (connect_timeout +
    // timeout) so it stays predictably under the controller's execution budget.
    'retries' => 1,
    'throw' => false,
    'report' => false,
],
```

The lines that differ from stock Laravel and are worth carrying over
verbatim are **`http`**, **`retries`**, and **`root`**:

- `http.connect_timeout` / `http.timeout` — the important one. With the SDK
  defaults, a stalled S3 connection blocks until PHP's `max_execution_time`
  fires, which is a **fatal error, not an exception**. `throw => false` does
  not save you, and neither does a `try`/`catch`. Bounding the transport is
  the only way to turn a network stall into something the app can handle.
- `retries => 1` — one retry, so the worst case is roughly
  `2 × (5 + 20) = 50s`, which stays under the controller's 60s budget (§ 4).
- `root` — an optional key prefix applied to every object. Lets several
  environments or apps share one bucket (`bookMyHotel/properties/…`). It is
  transparent: paths passed to `putFileAs`/`files` stay prefix-free, and
  `url()` includes the prefix.

Note that `FILESYSTEM_DISK` stays `local`. The S3 disk is always selected
explicitly via `Storage::disk('s3')`, never through the default, so local
filesystem usage elsewhere in the app is unaffected by S3 config.

### `.env`

```dotenv
AWS_ACCESS_KEY_ID=AKIA...
AWS_SECRET_ACCESS_KEY=...
AWS_DEFAULT_REGION=us-east-1
# Bare bucket name only — no protocol, host, or trailing path
# (e.g. "my-bucket", not a full S3 URL).
AWS_BUCKET=my-bucket
# Optional key prefix applied to every object written to the bucket.
AWS_ROOT=bookMyHotel
AWS_USE_PATH_STYLE_ENDPOINT=false
```

`AWS_URL` and `AWS_ENDPOINT` are read by the config but intentionally left
unset in `.env.example`:

- Leave `AWS_URL` unset and `Storage::url()` returns the SDK-generated
  virtual-hosted URL
  (`https://{bucket}.s3.{region}.amazonaws.com/{root}/{path}`). Set it to put
  CloudFront or a custom domain in front — but **existing rows keep the old
  host**, since the URL is frozen into the database at upload time (§ 8).
- Set `AWS_ENDPOINT` plus `AWS_USE_PATH_STYLE_ENDPOINT=true` to point the
  same code at MinIO / LocalStack / R2 instead of real S3. Nothing else
  changes.

---

## 3. AWS-side setup

Do this before any code will work end-to-end.

### Bucket

Create a standard bucket in `AWS_DEFAULT_REGION`. Two settings matter.

**Object Ownership = "Bucket owner enforced"** (the modern default). This
**disables ACLs entirely**. Consequences, which drive real code decisions
below:

- You must **not** pass `'public'` visibility to `putFileAs`. Doing so sends
  an `x-amz-acl` header the bucket rejects outright, and the upload fails.
  This is why every controller calls the three-argument
  `putFileAs($dir, $file, $name)` with no visibility argument.
- Public read access therefore has to come from a **bucket policy**, which
  is an infrastructure change, not an app-code one.

**Block Public Access** must be relaxed enough to allow a public-read bucket
policy (uncheck the two "block public … bucket policies" options), since the
app serves images by direct `<img src>` from the bucket.

### Bucket policy (public read)

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Sid": "PublicReadForImages",
    "Effect": "Allow",
    "Principal": "*",
    "Action": "s3:GetObject",
    "Resource": "arn:aws:s3:::my-bucket/bookMyHotel/*"
  }]
}
```

Scope `Resource` to the `AWS_ROOT` prefix if you use one; drop the prefix
segment if you don't.

### IAM policy for the app's credentials

The app only ever writes and lists — it never reads objects back through the
SDK and never deletes:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": "s3:PutObject",
      "Resource": "arn:aws:s3:::my-bucket/bookMyHotel/*"
    },
    {
      "Effect": "Allow",
      "Action": "s3:ListBucket",
      "Resource": "arn:aws:s3:::my-bucket",
      "Condition": { "StringLike": { "s3:prefix": ["bookMyHotel/*"] } }
    }
  ]
}
```

`ListBucket` is needed only by the media library (§ 6). Omit it and uploads
still work; the gallery just returns nothing.

**No CORS configuration is required.** Uploads go browser → your own origin
→ S3, so the browser never makes a cross-origin request to the bucket. Reads
are plain `<img>` tags, which are not CORS-gated. You would need CORS only
if you switched to presigned direct-to-S3 uploads.

---

## 4. The upload endpoint

All six controllers are byte-identical apart from the request class, the
class name, and the directory string. `PropertyImageController` in full:

```php
namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Controller;
use App\Http\Requests\Admin\UploadPropertyImageRequest;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

class PropertyImageController extends Controller
{
    public function store(UploadPropertyImageRequest $request): JsonResponse
    {
        // Forwarding a file to S3 can legitimately take longer than the platform's
        // default 30s, especially on a slow connection — the config/filesystems.php
        // 's3' disk's 'http'/'retries' settings bound the worst case to well under this.
        // Skipped under the test suite: set_time_limit() is a process-wide ceiling
        // with no reset, so calling it during a long-running full Pest run can fatal
        // an unrelated, later test once cumulative time since this call passes 60s —
        // uploads are instant under Storage::fake('s3') anyway.
        if (! app()->runningUnitTests()) {
            set_time_limit(60);
        }

        $image = $request->file('image');

        // The bucket has S3 Object Ownership set to "Bucket owner enforced", which
        // disables ACLs entirely — requesting 'public' visibility here would send an
        // ACL header the bucket rejects outright. Public read access must come from
        // a bucket policy instead (an infrastructure change, not an app-code one).
        $path = Storage::disk('s3')->putFileAs(
            'properties',
            $image,
            Str::uuid()->toString().'.'.$image->extension(),
        );

        abort_if($path === false, 500, 'Image upload failed.');

        return response()->json([
            'url' => Storage::disk('s3')->url($path),
        ]);
    }
}
```

Five decisions are encoded here:

1. **UUID filenames.** `Str::uuid().'.'.$image->extension()` — never the
   client's filename. Kills collisions, path traversal, and any leak of the
   uploader's local filenames. `->extension()` derives the extension from
   the *detected MIME type*, not the client-supplied name.
2. **Directory per entity type** — `properties`, `rooms`, `facilities`,
   `contents`, `regions`, `services`. This flat convention is the only
   record of what an object is for; the media library reads it back as the
   object's category (§ 6).
3. **No visibility argument** — see the Object Ownership note above.
4. **`abort_if($path === false, …)`.** The disk is configured
   `'throw' => false`, so a failed write returns `false` rather than
   throwing. Without this check the endpoint would happily return
   `{"url": "…/false"}` and the UI would save a broken URL.
5. **`set_time_limit(60)`, skipped in tests.** See § 10 — this one has a
   nasty failure mode.

### Validation — `app/Http/Requests/Admin/UploadPropertyImageRequest.php`

```php
public function rules(): array
{
    return [
        'image' => ['required', 'image', 'mimes:jpeg,jpg,png,webp', 'max:6144'],
    ];
}

public function messages(): array
{
    return [
        // The server's own upload_max_filesize rejects the file before Laravel
        // can evaluate the "max" rule below, so this is what actually fires
        // for oversized files.
        'image.uploaded' => 'The image could not be uploaded. It may be larger than the 6MB limit, so please try a smaller file.',
        'image.max' => 'The image must not be larger than 6MB.',
    ];
}
```

`authorize()` returns `true` — authorization is handled by route middleware
(§ 5), not the form request.

The `image.uploaded` override is the non-obvious part. If the file exceeds
PHP's `upload_max_filesize`/`post_max_size`, PHP discards it before Laravel
runs any rule, and Laravel reports the generic `uploaded` failure — the
`max:6144` message never fires. Without the override the user sees "The
image failed to upload", with no hint about size. Keep the app limit
(6144 KB) at or below the PHP limits, or this is the *only* message users
will ever see for large files.

### Routes — `routes/admin.php`

```php
Route::post('properties/images', [PropertyImageController::class, 'store'])
    ->middleware('throttle:20,1')
    ->name('properties.images.store');
```

Every one of the six is `throttle:20,1` (20 uploads per minute per user) and
sits inside a role-gated group — `role:Admin` for regions and contents,
`role:Admin,Manager` for properties, rooms, facilities, and services. The
throttle matters: without it the endpoint is an open pipe into your bucket
for anyone holding a valid admin session.

---

## 5. Authorization model

Three layers, in order:

1. `auth` — guests are redirected to login.
2. `role:…` group middleware — a Customer hitting any upload route gets 403.
3. `throttle:20,1` — per-user rate limit.

There is deliberately no per-object policy on uploads: an upload creates a
bucket object with no owner yet, so there is nothing to authorize *against*.
Ownership is enforced later, when the returned URL is saved onto a Property
or Room the user is allowed to edit.

---

## 6. Media library (listing and reuse)

`GET /admin/media-library` → `ImageGalleryController@index`. It lets admins
pick an image already in the bucket instead of re-uploading one.

The category map is the only place the directory convention is written down:

```php
private const DIRECTORY_TYPES = [
    'properties' => 'Property',
    'rooms'      => 'Room',
    'facilities' => 'Facility',
    'contents'   => 'Content',
    'regions'    => 'Region',
    'services'   => 'Service',
];
```

For each requested directory it lists objects and resolves a URL:

```php
foreach (Storage::disk('s3')->files($directory) as $path) {
    $url = Storage::disk('s3')->url($path);
    $shortId = substr(pathinfo($path, PATHINFO_FILENAME), 0, 8);

    $images->push([
        'url' => $url,
        'label' => $labelsByUrl[$url] ?? "{$typeLabel} Image · {$shortId}",
        'type' => $typeLabel,
    ]);
}
```

**Labels come from the database, not from S3.** `labelsByUrl()` builds a
`url => human name` map by querying every entity with a non-null `image_url`
(property name, "Property — Room type", content title, and so on). An object
still in the bucket but no longer referenced by any row — replaced, or left
over from an abandoned form — falls back to `"Property Image · a1b2c3d4"`.
Because UUID filenames carry no meaning, there is genuinely no way to
recover what an orphan was for. That is the accepted cost of the URL-only
persistence model.

Search filters on the resolved label, server-side, after the map is built.

**Scaling caveat.** `files()` is an unpaginated `ListObjectsV2` walk and
`labelsByUrl()` is a full table scan per entity type, on every request. Fine
for hundreds of images; introduce pagination and a proper media table well
before tens of thousands.

---

## 7. Frontend

### Uploader (`resources/js/pages/admin/regions/Form.vue`, and siblings)

Inertia v3's `useHttp` handles the multipart POST. A fresh instance is
created per upload so the state of a superseded upload can't bleed into the
next one:

```ts
import { store as uploadRegionImage } from '@/actions/App/Http/Controllers/Admin/RegionImageController';

type RegionImageUpload = ReturnType<
    typeof useHttp<{ image: File | null }, { url: string }>
>;

const imageUpload = ref<RegionImageUpload | null>(null);
const imageUploadError = ref<string | null>(null);
const isDraggingImage = ref(false);

function startImageUpload(file: File) {
    imageUploadError.value = null;

    const upload = useHttp<{ image: File | null }, { url: string }>({ image: file });

    imageUpload.value = upload;
    upload
        .post(uploadRegionImage().url, {
            onSuccess: (data) => {
                form.image_url = data.url;
            },
            onHttpException: () => {
                imageUploadError.value =
                    'Something went wrong uploading the image. Please try again.';
            },
            onNetworkError: () => {
                imageUploadError.value =
                    'Could not reach the server. Check your connection and try again.';
            },
        })
        .catch(() => {
            // Surfaced via onHttpException/onNetworkError above.
        });
}
```

Notes worth carrying over:

- `uploadRegionImage().url` comes from **Laravel Wayfinder**
  (`@laravel/vite-plugin-wayfinder`), which generates typed route helpers
  into `resources/js/actions/…`. Replace with a literal URL if you're not
  using it.
- The trailing `.catch(() => {})` is required — `useHttp` rejects the
  promise *as well as* invoking the callbacks, and an unhandled rejection
  would surface as a console error on every failed upload.
- **Upload is decoupled from form submit.** `form.image_url` is set the
  moment the upload resolves; the entity save is a separate later request. A
  user who uploads and then abandons the form leaves an orphan in the bucket
  (§ 10).
- File-input and drag-drop both funnel into `startImageUpload`. The input is
  reset with `input.value = ''` after each pick so re-choosing the same file
  fires `change` again.
- `clearImage()` sets `form.image_url = ''` and drops local state — it does
  **not** delete from S3.

On the markup side: `accept="image/jpeg,image/png,image/webp"` mirrors the
server's `mimes` rule, the input is `:disabled="imageUpload?.processing"`,
and errors render `imageUpload?.errors.image ?? imageUploadError` so
server-side validation messages and transport failures share one slot.

### Gallery modal (`resources/js/components/GalleryImageModal.vue`)

A `v-model:isOpen` dialog with category tabs, a 300 ms debounced search, and
a grid of thumbnails; picking one emits `select: [url]`, which the parent
form assigns straight to `form.image_url`.

The piece worth stealing is the **request-sequence guard**:

```ts
// S3 directory listings don't all take the same time (e.g. "All" fans out
// to three directories while a single category is one call), so responses
// can arrive out of request order. `gallery.processing` reflects whichever
// request settles *first*, not necessarily the latest one, so it can't be
// trusted as a loading indicator here — track our own `isLoading` and only
// let the request matching the current `requestSequence` touch shared state.
let requestSequence = 0;

function fetchImages() {
    loadError.value = null;
    isLoading.value = true;
    const sequence = ++requestSequence;

    gallery.get(galleryIndex().url, {
        onSuccess: (data) => {
            if (sequence !== requestSequence) return;
            images.value = data.images;
            isLoading.value = false;
        },
        // …same guard in onHttpException / onNetworkError
    });
}
```

Any UI that lists S3 directories with switchable filters needs this. Listing
latency varies a lot by directory size, so a slow "All" request can land
after a fast single-category one and repaint stale results.

### Rich text editor (`resources/js/components/RichTextEditor.vue`)

TipTap with `@tiptap/extension-image`. It takes an `uploadUrl` prop
(`:upload-url="uploadContentImage().url"` from `admin/contents/Index.vue`),
runs the exact same `useHttp` upload, and on success inserts the node:

```ts
editor.chain().focus().setImage({ src: data.url, alt: file.name }).run()
```

So inline article images and featured images land in the same `contents/`
prefix through the same endpoint.

---

## 8. Persistence

There is no media/attachment table. Each owning table has a nullable
`image_url` string column: `regions`, `properties`, `rooms`, `contents`,
`services`, `facilities`.

Every store/update request validates it identically:

```php
'image_url' => ['nullable', 'url', 'max:2048'],
```

`url` (not `string`) is what stops a client from POSTing arbitrary text into
the column, since the value arrives from the browser rather than from the
upload endpoint directly. Note this validates URL *shape*, not origin — a
determined admin could store a URL pointing anywhere. Add a host check
against `AWS_URL` or the bucket domain if you need images guaranteed
first-party.

**Consequence to accept up front:** the absolute URL is frozen into the
database at upload time. Change the bucket, region, or `AWS_ROOT`, or put
CloudFront in front later, and existing rows still point at the old host.
Migrating means a data migration across six tables, plus a scan of
`contents.body` for inline `<img src>`. Storing the *key* and resolving the
URL at render time avoids this — worth considering if you expect the CDN
story to change.

---

## 9. Testing

Never touch a real bucket. `Storage::fake('s3')` swaps the disk for an
in-memory local one; `putFileAs`, `url`, and `files` all work against it.

```php
test('an admin can upload a featured image and receives its S3 url', function () {
    Storage::fake('s3');
    $admin = User::factory()->admin()->create();

    $response = $this->actingAs($admin)->post(route('admin.contents.images.store'), [
        'image' => UploadedFile::fake()->image('cover.jpg'),
    ]);

    $response->assertOk();
    $response->assertJsonStructure(['url']);

    expect(Storage::disk('s3')->allFiles('contents'))->toHaveCount(1);
});
```

Each endpoint's test file covers the same four cases — guest redirect, wrong
role → 403, happy path (`assertOk` plus `assertJsonStructure(['url'])` plus
the object landing in the right directory), and a non-image file rejected
with `assertSessionHasErrors('image')`.

For the gallery, seed the fake disk and assert the labelling:

```php
Storage::fake('s3');
Storage::disk('s3')->put('properties/zen.jpg', 'contents');
// …then create a Property whose image_url is
// Storage::disk('s3')->url('properties/zen.jpg')
```

Also assert the orphan path — an object with no matching record gets the
generic `"Property Image · …"` fallback.

---

## 10. Known pitfalls

**`set_time_limit()` is process-wide and cannot be reset.** This is the one
that bites hardest. Calling it inside an upload controller during a
long-running Pest run sets a ceiling on the *whole PHP process*, not the
request — so an unrelated test running 60s later dies with a fatal timeout,
producing a failure that looks nothing like its cause. Hence the
`if (! app()->runningUnitTests())` guard. Uploads are instant under
`Storage::fake('s3')`, so the guard costs nothing in coverage.

**A stalled S3 connection is a fatal error, not an exception.** Without
`http.connect_timeout` / `http.timeout` on the disk, the request hangs until
`max_execution_time` kills it — uncatchable, and `'throw' => false` doesn't
help. Always bound the transport.

**Object Ownership "Bucket owner enforced" breaks `'public'` visibility.**
Passing a visibility argument to `putFileAs` sends an ACL header a modern
bucket rejects. Use a bucket policy for public read instead.

**PHP's `upload_max_filesize` pre-empts your `max:` rule.** The `max`
message never fires for genuinely oversized files; override `image.uploaded`
or users get an unhelpful generic error.

**`'throw' => false` means failures return `false`, not exceptions.** Check
`$path === false` or you will happily persist a URL ending in `/false`.

**Out-of-order gallery responses.** Directory listings vary in latency; a
shared `processing` flag reflects whichever request settles first. Use an
explicit request sequence (§ 7).

**Nothing ever deletes from S3.** Replacing an image, clearing one, or
abandoning a half-filled form all leave the object in the bucket forever,
with no back-reference to what it was for. Two mitigations, neither
implemented here:

- An S3 **lifecycle rule** expiring objects older than N days is the wrong
  tool on its own — it would delete images still referenced by live rows.
- A scheduled reconciliation command (list the bucket, diff against every
  `image_url` in the DB plus `<img src>` occurrences in `contents.body`,
  delete the difference beyond a grace period) is the real fix. Add
  `s3:DeleteObject` to the IAM policy if you build it.

**Bucket-shared environments need distinct `AWS_ROOT` prefixes.** Two
environments sharing a bucket without different prefixes will list each
other's images in the media library.

---

## 11. Replication checklist

1. `composer require league/flysystem-aws-s3-v3:"^3.35"`.
2. Copy the `s3` disk block from `config/filesystems.php` — keep `http`,
   `retries`, and `throw => false` exactly as written.
3. Create the bucket; leave Object Ownership at "Bucket owner enforced";
   relax Block Public Access enough for a policy; attach the public-read
   bucket policy scoped to your `AWS_ROOT` prefix.
4. Create an IAM user with `s3:PutObject` on `bucket/prefix/*` and
   `s3:ListBucket` on the bucket; put its keys in `.env` alongside
   `AWS_BUCKET`, `AWS_DEFAULT_REGION`, and `AWS_ROOT`.
5. Add a nullable `image_url` string column to each owning table; validate
   it as `['nullable', 'url', 'max:2048']` in every store/update request.
6. Add one upload controller and one form request per entity type, copying
   `PropertyImageController` and `UploadPropertyImageRequest` and changing
   only the directory string. Keep the `set_time_limit` guard, the
   no-visibility `putFileAs`, and the `abort_if($path === false, …)`.
7. Register each route with a role middleware group and `throttle:20,1`.
8. Wire the frontend uploader (`useHttp`, per-upload instance, trailing
   `.catch`), matching `accept` to the server's `mimes` rule.
9. Optional: add the media-library endpoint and gallery modal — remember the
   request-sequence guard.
10. Test everything against `Storage::fake('s3')`; cover guest, wrong-role,
    happy-path, and non-image cases per endpoint.
11. Decide up front whether to store the URL (simple, as here) or the object
    key (portable across CDN/bucket changes) — § 8.
