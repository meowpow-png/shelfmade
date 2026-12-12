# API

## Pages

### Serve Books Listing

Serves the books listing page.

**Path**

```text
GET /
GET /index.html
```

**Response**

Returns the rendered `text/html` listing page.

### Serve Editor Page

Serves the editor page for a book.

**Path**

```text
GET /{slug}.html
```

**Path Parameters**

| Parameter | Type   | Required | Description |
| --------- | ------ | -------- | ----------- |
| slug      | string | yes      | Book slug   |

**Response**

Returns the rendered `text/html` editor page, including the book's chapter data embedded for the client.

**Responses**

- `200 OK` - Page rendered successfully
- `404 Not Found` - Book not found

### Serve Preview Frame

Serves the document shell for the preview iframe. The body is left empty and filled in client-side via `repaginate()`/the preview-body route.

**Path**

```text
GET /{slug}-preview-frame
```

**Path Parameters**

| Parameter | Type   | Required | Description |
| --------- | ------ | -------- | ----------- |
| slug      | string | yes      | Book slug   |

**Response**

Returns an empty `text/html` document shell. `Cache-Control: no-store`.

**Responses**

- `200 OK` - Shell rendered successfully
- `404 Not Found` - Book not found

### Serve Preview Body

Server-side-renders a chapter's preview body, used to re-paginate a cached frame without reloading it.

**Path**

```text
GET /{slug}-preview-body
```

**Path Parameters**

| Parameter | Type   | Required | Description |
| --------- | ------ | -------- | ----------- |
| slug      | string | yes      | Book slug   |

**Response**

Returns the rendered `text/html` body fragment. `Cache-Control: no-store`.

**Responses**

- `200 OK` - Body rendered successfully
- `404 Not Found` - Book not found

### Serve Display Frame

Serves the scriptless shell for the frame that only displays already-paginated content.

**Path**

```text
GET /{slug}-display-frame
```

**Path Parameters**

| Parameter | Type   | Required | Description |
| --------- | ------ | -------- | ----------- |
| slug      | string | yes      | Book slug   |

**Response**

Returns the rendered `text/html` document shell. `Cache-Control: no-store`.

**Responses**

- `200 OK` - Shell rendered successfully
- `404 Not Found` - Book not found

### Serve Chapters

Returns a fresh chapter list read from disk, for re-syncing the editor pane after an external file edit.

**Path**

```text
GET /{slug}-chapters
```

**Path Parameters**

| Parameter | Type   | Required | Description |
| --------- | ------ | -------- | ----------- |
| slug      | string | yes      | Book slug   |

**Response (application/json)**

Returns an array of chapter objects.

| Field   | Type   | Description    |
| ------- | ------ | -------------- |
| slug    | string | Chapter slug   |
| title   | string | Chapter title  |
| content | string | Chapter source |

`Cache-Control: no-store`.

**Responses**

- `200 OK` - Chapter list returned successfully
- `404 Not Found` - Book not found

## Books

### Create Book

Creates a book.

**Path**

```text
POST /books
```

**Body (text/plain)**

The book title.

**Response (application/json)**

| Field | Type   | Description |
| ----- | ------ | ----------- |
| slug  | string | Book slug   |
| title | string | Book title  |

**Responses**

- `201 Created` - Book created successfully
- `400 Bad Request` - Title missing or too long

### Rename Book

Renames a book.

**Path**

```text
PUT /books/{slug}/title
```

**Path Parameters**

| Parameter | Type   | Required | Description |
| --------- | ------ | -------- | ----------- |
| slug      | string | yes      | Book slug   |

**Body (text/plain)**

The new book title.

**Response (application/json)**

| Field | Type   | Description |
| ----- | ------ | ----------- |
| slug  | string | Book slug   |
| title | string | Book title  |

**Responses**

- `200 OK` - Book renamed successfully
- `400 Bad Request` - Title missing or too long
- `404 Not Found` - Book not found

### Delete Book

Deletes a book.

**Path**

```text
DELETE /books/{slug}
```

**Path Parameters**

| Parameter | Type   | Required | Description |
| --------- | ------ | -------- | ----------- |
| slug      | string | yes      | Book slug   |

**Responses**

- `204 No Content` - Book deleted successfully
- `404 Not Found` - Book not found

## Chapters

### Create Chapter

Creates a chapter in a book.

**Path**

```text
POST /books/{slug}/chapters
```

**Path Parameters**

| Parameter | Type   | Required | Description |
| --------- | ------ | -------- | ----------- |
| slug      | string | yes      | Book slug   |

**Response (application/json)**

Returns the book's full chapter list. Same shape as `GET /{slug}-chapters`.

**Responses**

- `201 Created` - Chapter created successfully
- `404 Not Found` - Book not found

### Save Chapter

Writes a chapter's content to disk.

**Path**

```text
PUT /books/{slug}/chapters/{chapterSlug}
```

**Path Parameters**

| Parameter   | Type   | Required | Description  |
| ----------- | ------ | -------- | ------------ |
| slug        | string | yes      | Book slug    |
| chapterSlug | string | yes      | Chapter slug |

**Body (text/plain)**

The chapter's full source content.

**Responses**

- `204 No Content` - Chapter saved successfully
- `404 Not Found` - Book or chapter not found

### Preview Chapter

Renders a preview from unsaved content, decoupled from `saveChapter`'s success or failure.

**Path**

```text
POST /books/{slug}/chapters/{chapterSlug}/preview
```

**Path Parameters**

| Parameter   | Type   | Required | Description  |
| ----------- | ------ | -------- | ------------ |
| slug        | string | yes      | Book slug    |
| chapterSlug | string | yes      | Chapter slug |

**Body (text/plain)**

The chapter's unsaved source content.

**Response**

Returns the rendered `text/html` preview body. `Cache-Control: no-store`.

**Responses**

- `200 OK` - Preview rendered successfully
- `404 Not Found` - Book or chapter not found

### Rename Chapter

Renames a chapter.

**Path**

```text
PUT /books/{slug}/chapters/{chapterSlug}/title
```

**Path Parameters**

| Parameter   | Type   | Required | Description  |
| ----------- | ------ | -------- | ------------ |
| slug        | string | yes      | Book slug    |
| chapterSlug | string | yes      | Chapter slug |

**Body (text/plain)**

The new chapter title.

**Response (application/json)**

Returns the book's full chapter list. Same shape as `GET /{slug}-chapters`.

**Responses**

- `200 OK` - Chapter renamed successfully
- `400 Bad Request` - Title missing or too long
- `404 Not Found` - Book or chapter not found

### Reorder Chapter

Moves a chapter to a new position in the book.

**Path**

```text
PUT /books/{slug}/chapters/{chapterSlug}/order
```

**Path Parameters**

| Parameter   | Type   | Required | Description  |
| ----------- | ------ | -------- | ------------ |
| slug        | string | yes      | Book slug    |
| chapterSlug | string | yes      | Chapter slug |

**Body (text/plain)**

The target 1-based order, as an integer.

**Response (application/json)**

Returns the book's full chapter list. Same shape as `GET /{slug}-chapters`.

**Responses**

- `200 OK` - Chapter reordered successfully
- `400 Bad Request` - Order is not an integer within the book's chapter range
- `404 Not Found` - Book or chapter not found

### Delete Chapter

Deletes a chapter.

**Path**

```text
DELETE /books/{slug}/chapters/{chapterSlug}
```

**Path Parameters**

| Parameter   | Type   | Required | Description  |
| ----------- | ------ | -------- | ------------ |
| slug        | string | yes      | Book slug    |
| chapterSlug | string | yes      | Chapter slug |

**Response (application/json)**

Returns the book's full chapter list. Same shape as `GET /{slug}-chapters`.

**Responses**

- `200 OK` - Chapter deleted successfully
- `404 Not Found` - Book or chapter not found

## Static Assets

### Serve Runtime Asset

Serves an editor runtime asset: chrome CSS/JS, fonts, or the paged.js polyfill. Served raw, bypassing Vite's transform pipeline.

**Path**

```text
GET /shelfmade/{assetPath}
```

**Path Parameters**

| Parameter | Type   | Required | Description                      |
| --------- | ------ | -------- | -------------------------------- |
| assetPath | string | yes      | Path under the runtime asset dir |

**Responses**

- `200 OK` - Asset served successfully
- Falls through to the next middleware (no app-level 404) if the file doesn't exist

### Serve Book Asset

Serves one of a book's own assets: content CSS, images, or fonts. Served raw, bypassing Vite's transform pipeline.

**Path**

```text
GET /books/{slug}/{assetPath}
```

**Path Parameters**

| Parameter | Type   | Required | Description              |
| --------- | ------ | -------- | ------------------------ |
| slug      | string | yes      | Book slug                |
| assetPath | string | yes      | Path within the book dir |

**Responses**

- `200 OK` - Asset served successfully
- Falls through to the next middleware (no app-level 404) if the book or file doesn't exist

### Serve Chrome Bundle Asset

Serves a pre-built, content-hashed chrome asset shipped with the package. Serve mode only; dev serves its entry from source instead.

**Path**

```text
GET /assets/{assetPath}
```

**Path Parameters**

| Parameter | Type   | Required | Description                     |
| --------- | ------ | -------- | ------------------------------- |
| assetPath | string | yes      | Path under the chrome build dir |

**Response**

`Cache-Control: public, max-age=31536000, immutable`. Safe to cache forever since filenames are content-hashed by the chrome build.

**Responses**

- `200 OK` - Asset served successfully
- Falls through to the next middleware (no app-level 404) if the file doesn't exist

### Serve Component CSS

Serves a book's own component CSS, requested by absolute filesystem path. Used by pagedjs's Polisher, which XHRs stylesheets as raw CSS rather than loading them as a JS module.

**Path**

```text
GET /@fs/{cssPath}
```

**Path Parameters**

| Parameter | Type   | Required | Description                              |
| --------- | ------ | -------- | ---------------------------------------- |
| cssPath   | string | yes      | Absolute filesystem path to the CSS file |

**Responses**

- `200 OK` - Asset served successfully
- Falls through to the next middleware (no app-level 404) if the file doesn't exist
