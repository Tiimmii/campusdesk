import { ok } from "@/lib/errors/action-result";
import type {
  ProposeCustomRoleActionState,
  ResolveRoleTemplateChangeActionState,
} from "@/features/custom-roles/custom-roles-actions";

export const initialProposeCustomRoleState: ProposeCustomRoleActionState = ok({
  approvalRequestId: "",
  status: "",
});

export const initialResolveRoleTemplateChangeState: ResolveRoleTemplateChangeActionState =
  ok({
    approvalRequestId: "",
    status: "",
    roleTemplateId: null,
  });
