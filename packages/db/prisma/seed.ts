import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

interface TemplateFile {
  path: string;
  isDirectory: boolean;
  content?: string;
}

const nextjsFiles: TemplateFile[] = [
  { path: "src", isDirectory: true },
  { path: "src/app", isDirectory: true },
  {
    path: "package.json",
    isDirectory: false,
    content: JSON.stringify(
      {
        name: "nextjs-app",
        version: "0.1.0",
        private: true,
        scripts: {
          dev: "next dev --port 3000",
          build: "next build",
          start: "next start",
          lint: "next lint",
        },
        dependencies: {
          next: "15.1.6",
          react: "19.0.0",
          "react-dom": "19.0.0",
        },
        devDependencies: {
          "@types/node": "^20",
          "@types/react": "^19",
          "@types/react-dom": "^19",
          autoprefixer: "^10.4.20",
          postcss: "^8.5.1",
          tailwindcss: "^3.4.17",
          typescript: "^5",
        },
      },
      null,
      2,
    ),
  },
  {
    path: "tsconfig.json",
    isDirectory: false,
    content: JSON.stringify(
      {
        compilerOptions: {
          target: "ES2017",
          lib: ["dom", "dom.iterable", "esnext"],
          allowJs: true,
          skipLibCheck: true,
          strict: true,
          noEmit: true,
          esModuleInterop: true,
          module: "esnext",
          moduleResolution: "bundler",
          resolveJsonModule: true,
          isolatedModules: true,
          jsx: "preserve",
          incremental: true,
          plugins: [{ name: "next" }],
          paths: { "@/*": ["./src/*"] },
        },
        include: ["next-env.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts"],
        exclude: ["node_modules"],
      },
      null,
      2,
    ),
  },
  {
    path: "next.config.ts",
    isDirectory: false,
    content: `import type { NextConfig } from "next";

const nextConfig: NextConfig = {};

export default nextConfig;
`,
  },
  {
    path: "postcss.config.mjs",
    isDirectory: false,
    content: `export default {
  plugins: {
    tailwindcss: {},
    autoprefixer: {},
  },
};
`,
  },
  {
    path: "tailwind.config.ts",
    isDirectory: false,
    content: `import type { Config } from "tailwindcss";

export default {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {},
  },
  plugins: [],
} satisfies Config;
`,
  },
  {
    path: "src/app/globals.css",
    isDirectory: false,
    content: `@tailwind base;
@tailwind components;
@tailwind utilities;

body {
  @apply bg-zinc-950 text-zinc-50 antialiased;
}
`,
  },
  {
    path: "src/app/layout.tsx",
    isDirectory: false,
    content: `import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "New App",
  description: "Built with LiveStudio AI",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
`,
  },
  {
    path: "src/app/page.tsx",
    isDirectory: false,
    content: `export default function Home() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4">
      <h1 className="text-4xl font-bold tracking-tight">Hello, world</h1>
      <p className="text-zinc-400">
        Describe what you want to build in the chat and watch it come to life.
      </p>
    </main>
  );
}
`,
  },
];

const viteReactFiles: TemplateFile[] = [
  { path: "src", isDirectory: true },
  {
    path: "package.json",
    isDirectory: false,
    content: JSON.stringify(
      {
        name: "vite-react-app",
        private: true,
        version: "0.1.0",
        type: "module",
        scripts: {
          dev: "vite --port 3000 --host",
          build: "tsc -b && vite build",
          preview: "vite preview",
        },
        dependencies: {
          react: "^19.0.0",
          "react-dom": "^19.0.0",
        },
        devDependencies: {
          "@types/react": "^19.0.0",
          "@types/react-dom": "^19.0.0",
          "@vitejs/plugin-react": "^4.3.4",
          typescript: "~5.7.3",
          vite: "^6.0.11",
        },
      },
      null,
      2,
    ),
  },
  {
    path: "vite.config.ts",
    isDirectory: false,
    content: `import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: { host: true, port: 3000 },
});
`,
  },
  {
    path: "tsconfig.json",
    isDirectory: false,
    content: JSON.stringify(
      {
        compilerOptions: {
          target: "ES2020",
          useDefineForClassFields: true,
          lib: ["ES2020", "DOM", "DOM.Iterable"],
          module: "ESNext",
          skipLibCheck: true,
          moduleResolution: "bundler",
          allowImportingTsExtensions: true,
          isolatedModules: true,
          moduleDetection: "force",
          noEmit: true,
          jsx: "react-jsx",
          strict: true,
        },
        include: ["src"],
      },
      null,
      2,
    ),
  },
  {
    path: "index.html",
    isDirectory: false,
    content: `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Vite + React</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
`,
  },
  {
    path: "src/main.tsx",
    isDirectory: false,
    content: `import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
`,
  },
  {
    path: "src/App.tsx",
    isDirectory: false,
    content: `import { useState } from "react";

export default function App() {
  const [count, setCount] = useState(0);

  return (
    <main style={{ display: "grid", placeItems: "center", minHeight: "100vh", gap: 16 }}>
      <h1>Vite + React</h1>
      <button onClick={() => setCount((c) => c + 1)}>count is {count}</button>
    </main>
  );
}
`,
  },
  {
    path: "src/index.css",
    isDirectory: false,
    content: `:root {
  font-family: system-ui, -apple-system, sans-serif;
  color-scheme: dark;
  background: #09090b;
  color: #fafafa;
}

body {
  margin: 0;
}

button {
  padding: 0.6em 1.2em;
  border-radius: 8px;
  border: 1px solid #3f3f46;
  background: #18181b;
  color: inherit;
  font-size: 1em;
  cursor: pointer;
}
`,
  },
];

const expressApiFiles: TemplateFile[] = [
  { path: "src", isDirectory: true },
  {
    path: "package.json",
    isDirectory: false,
    content: JSON.stringify(
      {
        name: "express-api",
        version: "0.1.0",
        private: true,
        type: "module",
        scripts: {
          dev: "tsx watch src/server.ts",
          build: "tsc",
          start: "node dist/server.js",
        },
        dependencies: {
          express: "^4.21.2",
          cors: "^2.8.5",
          zod: "^3.24.1",
        },
        devDependencies: {
          "@types/cors": "^2.8.17",
          "@types/express": "^5.0.0",
          "@types/node": "^20",
          tsx: "^4.19.2",
          typescript: "^5.7.3",
        },
      },
      null,
      2,
    ),
  },
  {
    path: "tsconfig.json",
    isDirectory: false,
    content: JSON.stringify(
      {
        compilerOptions: {
          target: "ES2022",
          module: "NodeNext",
          moduleResolution: "NodeNext",
          outDir: "dist",
          rootDir: "src",
          strict: true,
          esModuleInterop: true,
          skipLibCheck: true,
        },
        include: ["src"],
      },
      null,
      2,
    ),
  },
  {
    path: "src/server.ts",
    isDirectory: false,
    content: `import express from "express";
import cors from "cors";
import { z } from "zod";

const app = express();
app.use(cors());
app.use(express.json());

interface Todo {
  id: string;
  title: string;
  done: boolean;
}

const todos = new Map<string, Todo>();

const createTodoSchema = z.object({ title: z.string().min(1).max(200) });

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

app.get("/todos", (_req, res) => {
  res.json([...todos.values()]);
});

app.post("/todos", (req, res) => {
  const parsed = createTodoSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const todo: Todo = {
    id: crypto.randomUUID(),
    title: parsed.data.title,
    done: false,
  };
  todos.set(todo.id, todo);
  res.status(201).json(todo);
});

app.patch("/todos/:id", (req, res) => {
  const todo = todos.get(req.params.id);
  if (!todo) return res.status(404).json({ error: "Not found" });
  todo.done = Boolean(req.body?.done);
  res.json(todo);
});

app.delete("/todos/:id", (req, res) => {
  const existed = todos.delete(req.params.id);
  res.status(existed ? 204 : 404).end();
});

const port = Number(process.env.PORT ?? 3000);
app.listen(port, () => {
  console.log(\`API listening on http://localhost:\${port}\`);
});
`,
  },
];

async function main() {
  console.log("Seeding templates...");

  const templates = [
    {
      slug: "nextjs-starter",
      name: "Next.js 15",
      description: "Full-stack React framework with App Router, TypeScript and Tailwind.",
      iconEmoji: "▲",
      framework: "nextjs",
      tags: ["react", "fullstack", "typescript", "tailwind"],
      files: nextjsFiles,
      installCommand: "pnpm install",
      devCommand: "pnpm dev",
      devPort: 3000,
    },
    {
      slug: "vite-react",
      name: "Vite + React",
      description: "Lightning-fast React SPA with Vite and TypeScript.",
      iconEmoji: "⚡",
      framework: "vite-react",
      tags: ["react", "spa", "typescript"],
      files: viteReactFiles,
      installCommand: "pnpm install",
      devCommand: "pnpm dev",
      devPort: 3000,
    },
    {
      slug: "express-api",
      name: "Express API",
      description: "REST API with Express, TypeScript and Zod validation.",
      iconEmoji: "🛠️",
      framework: "express",
      tags: ["api", "backend", "typescript"],
      files: expressApiFiles,
      installCommand: "pnpm install",
      devCommand: "pnpm dev",
      devPort: 3000,
    },
  ];

  for (const t of templates) {
    await prisma.template.upsert({
      where: { slug: t.slug },
      create: { ...t, files: t.files as object[] },
      update: {
        name: t.name,
        description: t.description,
        files: t.files as object[],
        tags: t.tags,
      },
    });
    console.log(`  ✓ ${t.name}`);
  }

  console.log("Seed complete.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
