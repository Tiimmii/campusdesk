import { z } from "zod";

const emailField = z.email("Use a valid email address.");
const displayNameField = z
  .string()
  .trim()
  .min(1, "Enter a display name.")
  .max(120, "Keep the name under 120 characters.");
const membershipIdField = z.uuid("Choose a valid team member.");

export const invitePlatformTeamMemberSchema = z
  .object({
    email: emailField,
    displayName: displayNameField,
  })
  .strict();

export const resendPlatformTeamInvitationSchema = z
  .object({
    membershipId: membershipIdField,
    email: emailField,
    displayName: displayNameField,
  })
  .strict();

export const revokePlatformMembershipAccessSchema = z
  .object({
    membershipId: membershipIdField,
  })
  .strict();

export const restorePlatformMembershipAccessSchema = z
  .object({
    membershipId: membershipIdField,
  })
  .strict();

export const removePlatformMembershipSchema = z
  .object({
    membershipId: membershipIdField,
  })
  .strict();

export type InvitePlatformTeamMemberInput = z.infer<
  typeof invitePlatformTeamMemberSchema
>;
export type ResendPlatformTeamInvitationInput = z.infer<
  typeof resendPlatformTeamInvitationSchema
>;
export type RevokePlatformMembershipAccessInput = z.infer<
  typeof revokePlatformMembershipAccessSchema
>;
export type RestorePlatformMembershipAccessInput = z.infer<
  typeof restorePlatformMembershipAccessSchema
>;
export type RemovePlatformMembershipInput = z.infer<
  typeof removePlatformMembershipSchema
>;
