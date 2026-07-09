import Link from "next/link";
import { Check, Zap, ArrowLeft } from "lucide-react";
import { PLANS } from "@livestudio/shared/plans";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ThemeToggle } from "@/components/theme-toggle";

export default function PricingPage() {
  const plans = (["FREE", "PRO", "TEAM"] as const).map((id) => PLANS[id]);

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
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <Link href="/sign-up">
              <Button size="sm">Get started</Button>
            </Link>
          </div>
        </div>
      </header>

      <main className="container py-20">
        <div className="mb-12 text-center">
          <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">Simple, honest pricing</h1>
          <p className="mx-auto mt-4 max-w-xl text-muted-foreground">
            Start free. Upgrade when you need more projects, premium models, and higher limits.
          </p>
        </div>

        <div className="mx-auto grid max-w-5xl gap-6 lg:grid-cols-3">
          {plans.map((plan) => (
            <div
              key={plan.id}
              className={`flex flex-col rounded-2xl border p-6 ${
                plan.id === "PRO" ? "border-primary shadow-xl" : "border-border"
              }`}
            >
              {plan.id === "PRO" && <Badge className="mb-3 w-fit">Most popular</Badge>}
              <h3 className="text-xl font-semibold">{plan.label}</h3>
              <p className="mt-2 text-4xl font-bold">
                ${plan.priceMonthlyUsd}
                <span className="text-base font-normal text-muted-foreground">/mo</span>
              </p>
              <ul className="mt-6 flex-1 space-y-3 text-sm">
                <li className="flex items-center gap-2">
                  <Check className="h-4 w-4 shrink-0 text-emerald-500" />
                  {plan.maxProjects === Number.MAX_SAFE_INTEGER ? "Unlimited" : plan.maxProjects} projects
                </li>
                <li className="flex items-center gap-2">
                  <Check className="h-4 w-4 shrink-0 text-emerald-500" />
                  {Number(plan.monthlyCreditsMicro / 1_000_000n).toLocaleString()} AI credits / month
                </li>
                <li className="flex items-center gap-2">
                  <Check className="h-4 w-4 shrink-0 text-emerald-500" />
                  {plan.maxSandboxMinutesPerMonth.toLocaleString()} sandbox minutes
                </li>
                <li className="flex items-center gap-2">
                  <Check className="h-4 w-4 shrink-0 text-emerald-500" />
                  {plan.concurrentSandboxes} concurrent sandboxes
                </li>
                {plan.premiumModels && (
                  <li className="flex items-center gap-2">
                    <Check className="h-4 w-4 shrink-0 text-emerald-500" />
                    Premium AI models (Opus, o3, Gemini Pro)
                  </li>
                )}
                {plan.maxWorkspaceMembers > 1 && (
                  <li className="flex items-center gap-2">
                    <Check className="h-4 w-4 shrink-0 text-emerald-500" />
                    Up to {plan.maxWorkspaceMembers} team members
                  </li>
                )}
                {plan.customDomains && (
                  <li className="flex items-center gap-2">
                    <Check className="h-4 w-4 shrink-0 text-emerald-500" />
                    Custom domains
                  </li>
                )}
              </ul>
              <Link href="/sign-up" className="mt-6">
                <Button className="w-full" variant={plan.id === "PRO" ? "default" : "outline"}>
                  {plan.id === "FREE" ? "Start free" : `Choose ${plan.label}`}
                </Button>
              </Link>
            </div>
          ))}
        </div>

        <div className="mt-12 text-center">
          <Link href="/" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-4 w-4" /> Back home
          </Link>
        </div>
      </main>
    </div>
  );
}
