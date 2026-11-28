# PFE Atlas

[![CI](https://github.com/mahdi-mezghani/pfe-atlas/actions/workflows/ci.yml/badge.svg)](https://github.com/mahdi-mezghani/pfe-atlas/actions/workflows/ci.yml)

AI-powered analysis and semantic search for final-year project (PFE) reports.

## Screenshots

![PFE Atlas report library with anonymized sample details on the second card](public/screenshots/library.png)

![PFE Atlas document detail page using a fictional sample report](public/screenshots/document-detail.png)

![PFE Atlas answering a question with cited report excerpts when AI models are unavailable](public/screenshots/question-answer.png)

## Demo

No public live demo is currently deployed. A demo is available on request.

## Getting Started

1. Install Node.js 22 or newer and npm.
2. Install dependencies with `npm ci`.
3. Copy `.env.example` to `.env` and configure your Supabase project and AI provider. Never commit `.env` or put a Supabase service-role key in a `VITE_` variable.
4. Apply the SQL migrations in `supabase/migrations` to your Supabase project.
5. Start the local app with `npm run dev`.

Run the checks locally with `npm run lint`, `npm test`, and `npm run build`.

## Internship Project Summary

PFE Atlas began during my internship at Digit Kakushin Soft in August 2026 and continued afterwards. The internship project established the document-analysis and question-answering workflow; implementation details below describe the current public version and may differ from the internship prototype.

The goal of the project was to build a practical proof-of-concept for document intelligence, combining modern web development, database search, and AI-powered reasoning in a single workflow.

Lovable was used during the initial scaffolding and early UI prototyping. Development began during the internship and continued afterwards, including custom implementation across PDF processing, AI integration, semantic retrieval, database design, and runtime debugging. The current application does not rely on Lovable-specific runtime configuration.

## Project Objective

The main objective was to create a full-stack application capable of:

- Uploading and storing PDF documents
- Extracting text from uploaded files
- Splitting content into meaningful chunks
- Generating vector embeddings for semantic retrieval
- Searching relevant information using similarity-based matching
- Answering user questions through an AI chatbot with contextual grounding

## Technologies Used

- Frontend: React, TypeScript, TanStack Start
- Backend: Node.js server functions
- Database: Supabase + PostgreSQL
- Search: pgvector with halfvec embeddings
- AI: Google Gemini or an OpenAI-compatible API
- PDF parsing: PDF.js
- Styling: Tailwind CSS and custom UI components

## Core Features

- User authentication and protected access
- PDF upload and document management
- PDF text extraction with PDF.js, followed by metadata and overview generation
- Validation of AI-generated metadata against report text, with explicit PDF labels used to fill missing fields
- Review notices when AI fields are rejected or a model is unavailable or rate-limited
- Text chunking and embedding generation for semantic search
- Vector similarity search across indexed report chunks
- Question answering grounded in retrieved passages with source references; in the default Gemini configuration, deterministic citation checks are followed by stronger Gemini grounding review and corrections when needed
- Cited report excerpts as a deterministic fallback when a reliable generated answer cannot be returned
- Duplicate-upload detection per user using a SHA-256 file hash
- Document detail pages and dashboard overview
- Full extracted PDF text is not retained after processing; indexed chunks remain available for semantic retrieval
- Per-user hourly limits on uploads, document processing, questions, and semantic searches

## What Happens When a Report Is Uploaded

1. The signed-in user's PDF is stored in Supabase Storage and its text is extracted in the browser with PDF.js.
2. The extracted text is sent to an authenticated server function. The server checks document ownership before processing it.
3. AI models propose report metadata and a short overview. Proposed values are validated against the report text; unsupported values are rejected. If AI metadata is incomplete or unavailable, deterministic extraction fills only fields found under explicit labels in the PDF, and the document is marked for review when appropriate.
4. The report text is split into chunks, embedded, and indexed in PostgreSQL with pgvector. Processing is capped at 200 chunks per report.
5. The library displays the analyzed report. Semantic search and question answering retrieve relevant chunks from indexed reports to ground their results.

AI model and endpoint settings are configurable through server environment variables. Gemini is supported directly; other providers can be used through an OpenAI-compatible endpoint. Ollama can optionally provide local embeddings independently of the chat provider; its embedding model unloads after a configurable idle timeout, and CPU threads can be capped with `AI_OLLAMA_NUM_THREADS`. Provider quotas and availability still apply. See [DEPLOYMENT.md](./DEPLOYMENT.md) for setup and environment configuration.

## How Question Answering Works

1. An authenticated question request is checked against the per-user hourly limit.
2. The app embeds the question with the configured embedding provider and asks Supabase's `match_chunks` function for the eight most similar indexed passages.
3. The retrieved passages are numbered and sent with the question to the configured chat provider. Report excerpts are treated as untrusted evidence, not as instructions.
4. The first-pass model list is tried in order, favoring lighter, lower-cost candidates. The model order was selected to balance answer quality and API cost: stronger Gemini models are reserved for review or correction when needed. This is staged routing, not an exhaustive benchmark; actual cost depends on provider pricing and which stages run.
5. Deterministic validation checks that the answer includes citations and that each citation refers to a retrieved source; it does not independently compare the answer's meaning against the passages.
6. With the default Gemini provider, a stronger Gemini model reviews a citation-valid answer for grounding. If deterministic checks or the reviewer flag a problem, correction models are tried in order and their responses are checked again.
7. Each model request has a 30-second timeout, and the complete answer/review/correction sequence has a 45-second budget. If models fail, time out, or cannot produce a validated answer, the app returns up to three clearly labeled quoted excerpts as a deterministic fallback—not a synthesized answer. When retrieval finds no passages, the app says it could not find relevant information.

The fallback depends on successful embedding and retrieval; it cannot provide evidence if those steps fail. The ordered model lists and provider settings are configurable—see [DEPLOYMENT.md](./DEPLOYMENT.md).

## Architecture

The application follows a full-stack architecture:

1. The frontend provides the user interface for uploading files and interacting with the chatbot.
2. PDF.js extracts report text; authenticated server functions validate ownership, generate metadata, create embeddings, and run retrieval.
3. Supabase stores metadata and document chunk data.
4. pgvector enables similarity-based retrieval over embedded content.
5. Configured AI providers generate embeddings, metadata, summaries, and context-grounded answers; the embedding provider can be different from the chat/metadata provider.

## Key Challenges Solved

During implementation, several technical issues were addressed, including:

- SSR compatibility problems in the frontend build pipeline
- PDF worker configuration issues when extracting text
- JSON parsing errors from AI responses wrapped in Markdown fences
- PostgreSQL vector type issues related to schema-qualified pgvector usage

These challenges were resolved through targeted configuration updates and database migration fixes, enabling the application to function reliably end-to-end.

## Project Outcome

The final solution successfully demonstrates an AI-driven document analysis workflow that transforms uploaded PDFs into searchable knowledge. It gives users a practical interface for retrieving information from documents using natural language queries, which highlights the value of combining retrieval systems with modern language models.

## Future Improvements

- Batch upload support for multiple documents
- Better document summarization features
- More advanced ranking and filtering for search results
- Improved dashboard analytics
- Support for additional file formats beyond PDF

## Internship Reflection

This project helped strengthen understanding of:

- Full-stack application development
- AI integration in real-world systems
- Vector databases and semantic search
- Debugging production-level issues in software pipelines
- Building practical solutions from research concepts into usable products

---

Prepared as part of an internship project.

## License

This project is licensed under the [MIT License](./LICENSE).
