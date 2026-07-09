import Link from "next/link";
import { auth } from "@clerk/nextjs/server";
import { ArrowRight, Boxes, Cpu, GitBranch, Rocket, Terminal, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";

export default async function LandingPage() {
  const { userId } = await auth();

  const features = [
    {
      icon: Cpu,
      title: "Multi-agent engine",
      body: "A planner, architect, and specialized engineers collaborate through LangGraph to build real features end to end.",
    },
    {
      icon: Terminal,
      title: "Sandboxed runtime",
      body: "Every project runs in its own container with a live terminal, package installs, and instant preview.",
    },
    {
      icon: Zap,
      title: "Streaming everything",
      body: "Token-by-token chat, live agent steps, and real-time file diffs — nothing feels like waiting.",
    },
    {
      icon: GitBranch,
      title: "Git built in",
      body: "Commit, branch, merge, and push to GitHub or GitLab without leaving the workspace.",
    },
    {
      icon: Boxes,
      title: "Any model",
      body: "Claude, GPT, Gemini, DeepSeek, Llama and OpenRouter — switch models mid-conversation.",
    },
    {
      icon: Rocket,
      title: "One-click deploy",
      body: "Ship to Vercel, Netlify, Cloudflare, Railway, or Docker straight from your project.",
    },
  ];

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-40 border-b border-border/60 bg-background/70 backdrop-blur-xl">
        <div className="container flex h-16 items-center justify-between">
          <Link href="/" className="flex items-center gap-2 font-semibold">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <Zap className="h-4 w-4" />
            </span>
            LiveStudio AI
          </Link>
          <nav className="flex items-center gap-2">
            <Link href="/pricing">
              <Button variant="ghost" size="sm">
                Pricing
              </Button>
            </Link>
            <ThemeToggle />
            {userId ? (
              <Link href="/dashboard">
                <Button size="sm">
                  Open app <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
            ) : (
              <>
                <Link href="/sign-in">
                  <Button variant="ghost" size="sm">
                    Sign in
                  </Button>
                </Link>
                <Link href="/sign-up">
                  <Button size="sm">Get started</Button>
                </Link>
              </>
            )}
          </nav>
        </div>
      </header>

      <main>
        <section className="container relative overflow-hidden py-24 text-center sm:py-32">
          <div className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[500px] bg-[radial-gradient(ellipse_at_top,hsl(var(--primary)/0.18),transparent_60%)]" />
          <div className="mx-auto max-w-3xl animate-fade-in">
            <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-border bg-muted/50 px-4 py-1.5 text-xs font-medium text-muted-foreground">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              A senior engineering team, on demand
            </div>
            <h1 className="text-balance text-5xl font-bold tracking-tight sm:text-7xl">
              Describe it. <span className="text-primary">Watch it get built.</span>
            </h1>
            <p className="mx-auto mt-6 max-w-2xl text-balance text-lg text-muted-foreground">
              LiveStudio AI turns natural language into working software. Plan, build, debug,
              preview, and deploy — in one live workspace, with AI that codes like a senior
              engineer.
            </p>
            <div className="mt-10 flex items-center justify-center gap-3">
              <Link href={userId ? "/dashboard" : "/sign-up"}>
                <Button size="lg" className="gap-2">
                  Start building <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
              <Link href="/pricing">
                <Button size="lg" variant="outline">
                  See pricing
                </Button>
              </Link>
            </div>
          </div>
        </section>

        <section className="container py-16">
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {features.map((f) => (
              <div
                key={f.title}
                className="group rounded-2xl border border-border bg-card p-6 transition-all hover:border-primary/40 hover:shadow-lg"
              >
                <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                  <f.icon className="h-5 w-5" />
                </div>
                <h3 className="mb-2 font-semibold">{f.title}</h3>
                <p className="text-sm text-muted-foreground">{f.body}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="container py-24 text-center">
          <div className="mx-auto max-w-2xl rounded-3xl border border-border bg-gradient-to-b from-primary/10 to-transparent p-12">
            <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
              Your next app is one sentence away
            </h2>
            <p className="mx-auto mt-4 max-w-lg text-muted-foreground">
              Join builders shipping real products with AI. Start free — no credit card required.
            </p>
            <Link href={userId ? "/dashboard" : "/sign-up"}>
              <Button size="lg" className="mt-8 gap-2">
                Get started free <ArrowRight className="h-4 w-4" />
              </Button>
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-border py-10">
        <div className="container flex flex-col items-center justify-between gap-4 text-sm text-muted-foreground sm:flex-row">
          <p>© {new Date().getFullYear()} LiveStudio AI. All rights reserved.</p>
          <div className="flex gap-6">
            <Link href="/pricing" className="hover:text-foreground">
              Pricing
            </Link>
            <Link href="/sign-in" className="hover:text-foreground">
              Sign in
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
