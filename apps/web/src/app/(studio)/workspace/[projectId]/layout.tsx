import { redirect } from "next/navigation";
import { auth } from "@clerk/nextjs/server";

export default async function StudioLayout({ children }: { children: React.ReactNode }) {
  const { userId } = await auth();
  if (!userId) redirect("/sign-in");
  return <div className="h-screen w-screen overflow-hidden bg-background">{children}</div>;
}
