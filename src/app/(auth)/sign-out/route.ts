import { signOutAction } from "@/features/auth/actions";

export async function GET() {
  await signOutAction();
}
