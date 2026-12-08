import "server-only";
import { createHash } from "node:crypto";
import { isCollaboratorRole } from "./collaboratorRole.mjs";

import { cache } from "react";
import { cookies, headers } from "next/headers";
import { serverSupabase } from "@/lib/serverSupabase";
import {
  createSignedSessionToken,
  SESSION_TTL_SECONDS,
  sessionTtlSeconds,
  verifySignedSessionToken,
} from "@/lib/sessionToken";
import {
  normalizePermissions,
  type PermissionSet,
} from "@/lib/permissions";
import { normalizeAccountPreferences, type AccountPreferences } from "@/lib/accountPreferences";
import { loadRbacActor } from "@/lib/rbac/repository";

export const SESSION_COOKIE = "thoidai_work_session";

export type ServerAuthUser = {
  id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  username: string | null;
  department_id: string | null;
  department_code: string | null;
  role_code: string;
  role_name: string;
  role_level: number;
  active: boolean;
  session_version: number;
  must_change_password: boolean;
  is_department_manager: boolean;
  permissions: PermissionSet;
  avatar_url: string | null;
  preferences: AccountPreferences;
  rbacPermissions: string[];
  rbacPermissionScopes: Record<string, string[]>;
};

function secret() {
  const value = process.env.SESSION_SECRET;
  if (!value || value.length < 32) throw new Error("SESSION_SECRET must contain at least 32 characters.");
  return value;
}

export function createSessionToken(userId: string, sessionVersion: number, mustChangePassword = false, remember = false) {
  return createSignedSessionToken({ userId, sessionVersion, mustChangePassword, remember, secret: secret() });
}

export function verifySessionToken(token: string | undefined) {
  return verifySignedSessionToken({ token, secret: secret() });
}

// Deduplicated per server render: a page and the components it renders share one lookup.
// Route handlers are outside React rendering, so each call there still reads fresh data.
export const getSessionUser = cache(async (): Promise<ServerAuthUser | null> => {
  const requestHeaders = await headers();
  const authorization = requestHeaders.get("authorization");
  const bearer = authorization?.match(/^Bearer\s+([^\s]+)$/i)?.[1];
  const cookieToken = (await cookies()).get(SESSION_COOKIE)?.value;
  const token = cookieToken ?? bearer;
  const session = verifySessionToken(token);
  if (!session) return null;

  const { data, error } = await serverSupabase
    .from("staff_users")
    .select(
      "id,full_name,email,phone,username,department_id,job_title_id,active,session_version,must_change_password,avatar_path,preferences,departments!staff_users_department_id_fkey(code)," +
      "roles(code,name,level,active,role_permissions(" +
      "can_manage_users,can_manage_permissions,can_create_task," +
      "can_edit_all_tasks,can_comment,can_assign_task," +
      "can_view_department_tasks,can_evaluate_step1," +
      "can_evaluate_step2,can_manage_rubrics)),job_titles(code)",
    )
    .eq("id", session.userId)
    .eq("active", true)
    .single();
  if (error || !data) return null;

  const row = data as unknown as {
    id: string;
    full_name: string;
    email: string | null;
    phone: string | null;
    username: string | null;
    department_id: string | null;
    departments: { code: string } | null;
    job_titles: { code: string } | null;
    active: boolean;
    session_version: number;
    must_change_password: boolean;
    avatar_path: string | null;
    preferences: unknown;
    roles: {
      code: string;
      name: string;
      level: number;
      active: boolean;
      role_permissions: Partial<PermissionSet> | null;
    } | null;
  };
  if (session.sessionVersion !== row.session_version) return null;
  if (!row.roles) return null;
  const collaborator = isCollaboratorRole(row.roles.code);
  const isDepartmentManager = !collaborator && row.job_titles?.code === "truong_phong";
  const avatarVersion = row.avatar_path ? createHash("sha256").update(row.avatar_path).digest("hex").slice(0, 12) : null;

  const rbacActor = await loadRbacActor({ id: row.id, department_id: row.department_id, role_code: row.roles.code });
  return {
    id: row.id,
    full_name: row.full_name,
    email: row.email,
    phone: row.phone,
    username: row.username,
    department_id: row.department_id,
    department_code: row.departments?.code ?? null,
    role_code: row.roles.code,
    role_name: row.roles.name,
    role_level: row.roles.level,
    active: row.active,
    session_version: row.session_version,
    must_change_password: row.must_change_password,
    is_department_manager: isDepartmentManager,
    permissions: normalizePermissions(collaborator ? { can_comment: row.roles.active } : row.roles.active ? row.roles.role_permissions : null),
    avatar_url: avatarVersion ? `/api/account/avatar?v=${avatarVersion}` : null,
    preferences: normalizeAccountPreferences(row.preferences),
    rbacPermissions: [...new Set(rbacActor.grants.filter((grant) => !collaborator || (["task.view", "task.comment"].includes(grant.permissionCode) && grant.scope === "assigned")).map((grant) => grant.permissionCode))],
    rbacPermissionScopes: Object.fromEntries((rbacActor.permissions ?? []).filter((permission) => !collaborator || ["task.view", "task.comment"].includes(permission.permissionCode)).map((permission) => [permission.permissionCode, collaborator ? permission.effectiveScopes.filter((scope) => scope === "assigned") : permission.effectiveScopes])),
  };
});

export async function isSameOriginRequest() {
  const requestHeaders = await headers();
  const origin = requestHeaders.get("origin");
  const host = requestHeaders.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export const sessionCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "strict" as const,
  path: "/",
  maxAge: SESSION_TTL_SECONDS,
};

export function sessionCookieOptionsFor(remember = false, mustChangePassword = false) {
  return { ...sessionCookieOptions, maxAge: sessionTtlSeconds(remember, mustChangePassword) };
}
