import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";
import dotenv from "dotenv";

dotenv.config();

const app = express();
const PORT = 3000;

// Increase payload size limit to handle high-res base64 image uploads
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));

// Lazy GoogleGenAI instance initialization
let aiClient: GoogleGenAI | null = null;

function getAI(): GoogleGenAI {
  if (!aiClient) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error("GEMINI_API_KEY missing in environment variables.");
    }
    aiClient = new GoogleGenAI({ apiKey });
  }
  return aiClient;
}

// Health check endpoint
app.get("/api/health", (_req, res) => {
  const hasKey = Boolean(process.env.GEMINI_API_KEY);
  res.json({
    status: "ok",
    app: "Aplikasi Metadata Microstock Cerdas",
    geminiKeyConfigured: hasKey
  });
});

// Single or Batch Metadata Generation API endpoint
app.post("/api/analyze-metadata", async (req, res) => {
  try {
    const {
      base64Data,
      mimeType,
      conceptPrompt,
      fileName,
      options = {}
    } = req.body;

    const language = options.language || "id";
    const mediaType = options.mediaType || "photo";
    const styleTone = options.styleTone || "commercial";
    const customKeywords = options.customKeywords || "";
    const targetPlatforms = options.targetPlatforms || ["shutterstock", "adobestock", "freepik"];
    const maxKeywords = Number(options.maxKeywords) || 40;

    const ai = getAI();

    // Construct detailed instruction for Microstock Metadata Generation
    const promptText = `
You are an expert AI Microstock SEO Specialist and Metadata Keyworder.
Your task is to generate high-converting, professional, and search-engine optimized (SEO) metadata for stock agency submission (Shutterstock, Adobe Stock, Freepik, Getty Images/iStock, Depositphotos).

Input Information:
- File Name: ${fileName || "unnamed"}
- Media Type: ${mediaType} (photo, vector, illustration, 3d, video)
- Style Tone: ${styleTone}
- User Custom Keywords / Hints: ${customKeywords || "None"}
- Target Platforms: ${targetPlatforms.join(", ")}
- Desired Number of Keywords: ${maxKeywords} keywords
- Language requested for primary output: ${language === "id" ? "Indonesian (and provide English Title too)" : "English"}

${conceptPrompt ? `Concept Description / Prompt provided by user: "${conceptPrompt}"` : "Analyze the attached visual image carefully."}

Rules for Metadata Generation:
1. TITLE:
   - Must be clear, descriptive, high CTR, and natural.
   - Avoid keyword stuffing or spammy words ("photo of", "nice", "awesome", "cheap", "buy now").
   - Include main subject, setting, action, color palette, and key visual attributes.
   - Ideal length: 50 to 120 characters.
   - If output language is Indonesian, also provide 'titleEn' in English because stock agencies require English titles!

2. DESCRIPTION:
   - Provide a full 1-2 sentence detailed description describing the composition, lighting, subject, and background.

3. KEYWORDS:
   - Generate EXACTLY between ${Math.max(25, maxKeywords - 5)} and ${Math.min(50, maxKeywords)} highly relevant keywords in English (stock platforms index in English).
   - Order keywords strictly by RELEVANCE: top 5 MUST be the most critical subject tags (crucial for Adobe Stock).
   - Mix specific niche terms (e.g., 'nasi goreng', 'indonesian food') with general category terms (e.g., 'asian cuisine', 'dinner', 'meal', 'food photography').
   - All keywords must be lowercase, single words or tightly bound phrases (2 words max per tag).
   - No duplicate tags.

4. CATEGORY:
   - Choose the 1 best Primary Category and 1 Secondary Category from standard microstock taxonomies (e.g., 'Food & Beverage', 'Business / Finance', 'Abstract / Backgrounds', 'Nature / Environment', 'Technology', 'People / Lifestyle', 'Vectors / Illustrations', '3D Renders').

5. EDITORIAL STATUS:
   - Set editorial to true ONLY if identifiable brand logos, trademarks, or famous landmarks / public events are present. Otherwise false.

6. QUALITY AUDIT & TIPS:
   - Give a qualityScore out of 100 based on metadata commercial potential.
   - Provide 2-3 short actionable tips for microstock submission.

Return JSON strictly matching the requested schema.
`;

    // Multimodal contents array
    const contents: any[] = [];

    if (base64Data && mimeType) {
      // Clean base64 string if it contains data prefix
      const cleanBase64 = base64Data.replace(/^data:[^;]+;base64,/, "");
      contents.push({
        inlineData: {
          data: cleanBase64,
          mimeType: mimeType || "image/jpeg"
        }
      });
    }

    contents.push(promptText);

    // Schema definition using GenAI Type enum
    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        title: {
          type: Type.STRING,
          description: "Primary title in requested language (e.g. Indonesian or English)"
        },
        titleEn: {
          type: Type.STRING,
          description: "English title (essential for Shutterstock/Adobe Stock/Freepik)"
        },
        description: {
          type: Type.STRING,
          description: "Detailed description of the visual asset"
        },
        keywords: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: "Array of 30-50 SEO keywords sorted by relevance"
        },
        primaryCategory: {
          type: Type.STRING,
          description: "Primary microstock category"
        },
        secondaryCategory: {
          type: Type.STRING,
          description: "Secondary microstock category"
        },
        editorial: {
          type: Type.BOOLEAN,
          description: "True if asset is for Editorial use only"
        },
        qualityScore: {
          type: Type.INTEGER,
          description: "Score out of 100 for SEO & commercial appeal"
        },
        qualityTips: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: "2-3 short tips for better submission approval"
        }
      },
      required: ["title", "titleEn", "description", "keywords", "primaryCategory", "secondaryCategory", "editorial", "qualityScore", "qualityTips"]
    };

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents,
      config: {
        responseMimeType: "application/json",
        responseSchema,
        temperature: 0.2
      }
    });

    const textOutput = response.text;
    if (!textOutput) {
      throw new Error("No response generated from Gemini AI.");
    }

    const parsedData = JSON.parse(textOutput);

    res.json({
      success: true,
      data: parsedData
    });

  } catch (error: any) {
    console.error("Error in /api/analyze-metadata:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Gagal menganalisis metadata dengan Gemini AI."
    });
  }
});

// Keyword Enhancement / Suggestion API
app.post("/api/enhance-keywords", async (req, res) => {
  try {
    const { title, currentKeywords = [], category } = req.body;
    const ai = getAI();

    const prompt = `
Given the microstock asset title: "${title || ''}" and existing keywords: ${JSON.stringify(currentKeywords)},
suggest 15 additional high-performing niche and long-tail stock keywords in English.
Return JSON with format: { "suggestedKeywords": ["tag1", "tag2", ...] }
`;

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: [prompt],
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            suggestedKeywords: {
              type: Type.ARRAY,
              items: { type: Type.STRING }
            }
          },
          required: ["suggestedKeywords"]
        }
      }
    });

    const parsed = JSON.parse(response.text || "{}");
    res.json({ success: true, keywords: parsed.suggestedKeywords || [] });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Vite & Static file handling setup
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
