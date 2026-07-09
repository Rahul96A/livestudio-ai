import { router } from "../trpc";
import { workspaceRouter } from "./workspace";
import { projectRouter } from "./project";
import { fileRouter } from "./file";
import { chatRouter } from "./chat";
import { agentRouter } from "./agent";
import { promptRouter } from "./prompt";
import { gitRouter } from "./git";
import { deployRouter } from "./deploy";
import { sandboxRouter } from "./sandbox";
import { billingRouter } from "./billing";
import {
  adminRouter,
  commentRouter,
  memoryRouter,
  notificationRouter,
  templateRouter,
  usageRouter,
  userRouter,
} from "./misc";

export const appRouter = router({
  workspace: workspaceRouter,
  project: projectRouter,
  file: fileRouter,
  chat: chatRouter,
  agent: agentRouter,
  prompt: promptRouter,
  git: gitRouter,
  deploy: deployRouter,
  sandbox: sandboxRouter,
  billing: billingRouter,
  template: templateRouter,
  user: userRouter,
  memory: memoryRouter,
  comment: commentRouter,
  usage: usageRouter,
  notification: notificationRouter,
  admin: adminRouter,
});

export type AppRouter = typeof appRouter;
