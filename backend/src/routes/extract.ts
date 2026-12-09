/**
 * POST /api/extract-pdf
 * multipart/form-data field name: "file"
 * Returns { text, numpages, filename }.
 */
import { Router } from "express";
import multer from "multer";

export const extractRouter = Router();

// Keep the file in memory — fine for interview-sized PDFs.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10 MB
  },
  fileFilter: (_req, file, cb) => {
    // Accept PDFs by MIME type or by .pdf extension (some browsers are messy).
    const isPdf =
      file.mimetype === "application/pdf" ||
      file.originalname.toLowerCase().endsWith(".pdf");

    if (!isPdf) {
      cb(new Error("Only PDF uploads are allowed."));
      return;
    }
    cb(null, true);
  },
});

extractRouter.post("/", (req, res) => {
  // multer is middleware; wrap it so we can return JSON errors cleanly.
  upload.single("file")(req, res, async (err: unknown) => {
    try {
      if (err) {
        const message = err instanceof Error ? err.message : "Upload failed.";
        res.status(400).json({ error: message });
        return;
      }

      if (!req.file) {
        res.status(400).json({
          error: 'Missing file. Send multipart/form-data with field name "file".',
        });
        return;
      }

      // Lazy-load so a PDF library issue cannot crash the whole server on boot.
      const { extractTextFromPdf } = await import("../services/pdf.js");
      const { text, numpages } = await extractTextFromPdf(req.file.buffer);

      res.json({
        filename: req.file.originalname,
        numpages,
        text,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      console.error("[extract-pdf]", message);
      res.status(500).json({
        error: "Could not extract text from that PDF. Is the file valid?",
      });
    }
  });
});
