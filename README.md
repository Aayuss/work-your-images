# Work Your Images

A private, browser-based image workspace for quick edits, format changes, OCR, PDF conversion, and batch exports.

Upload an image and work directly on its preview. The app uses browser APIs for image processing and runs OCR locally, so everyday image tasks stay fast and self-contained.

## Features

- Compress images with adjustable quality
- Resize images to custom dimensions
- Crop and rotate images with an on-canvas selection
- Convert between PNG, JPG, and WebP
- Apply a 2× enhancement export
- Remove selected areas with a local patching effect
- Blur or redact selected regions
- Add editable text watermarks
- Use the basic editor for text, arrows, brightness, and contrast
- Fit images to Instagram, Story/Reel, X/LinkedIn, YouTube, and Pinterest presets
- Export an image as a PDF
- Render the first page of a PDF as PNG or JPG
- Extract text from images with local English OCR
- Batch-process multiple images and download WebP outputs

## Privacy

Image processing happens in your browser. OCR assets are bundled in `public/ocr` and `public/tessdata`, allowing the included English OCR workflow to run locally rather than uploading an image to a remote service.

The app may temporarily retain the current image in browser session storage so it remains available while switching tools. That data is scoped to the current browser session.

## Built With

- [Next.js](https://nextjs.org/) and React
- TypeScript
- Tailwind CSS
- Browser Canvas API for transformations and exports
- [Tesseract.js](https://github.com/naptha/tesseract.js) for local OCR
- `pdfjs-dist` for PDF page rendering
- `@dnd-kit` for rearranging batch items

## Getting Started

### Prerequisites

- Node.js 20 or newer
- pnpm (recommended; the repository includes a `pnpm-lock.yaml`)

### Install and run

```bash
pnpm install
pnpm dev
```

Then visit [http://localhost:3000](http://localhost:3000).

To use npm instead:

```bash
npm install
npm run dev
```

## Available Scripts

| Command | Description |
| --- | --- |
| `pnpm dev` | Start the local development server. |
| `pnpm build` | Create a production build. |
| `pnpm start` | Run the production build locally. |
| `pnpm lint` | Run ESLint. |

## Project Structure

```text
src/app/
  page.tsx        Image workspace and processing tools
  [tool]/page.tsx Tool-specific URL entry point
public/
  ocr/            Bundled Tesseract worker and core files
  tessdata/       English OCR language data
```

## Notes

- OCR is configured for English (`eng`) language data.
- PDF-to-image currently renders page 1 of the selected PDF.
- Large images and batch jobs use browser memory; processing time depends on the image dimensions and your device.

