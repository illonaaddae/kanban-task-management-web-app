import type { Types } from "mongoose";
import type { OrganizationDocument, OrgMemberRole } from "../models/Organization";
import type { UserDocument } from "../models/User";
import type { EffectiveOrgRole } from "../middlewares/orgAccess";
import { boardRepository } from "../repositories/boardRepository";
import { invitationRepository } from "../repositories/invitationRepository";
import { organizationRepository } from "../repositories/organizationRepository";
import { AppError } from "../utils/AppError";

/** One person in an organization, flattened for the client. */
export interface OrgMemberView {
  id: string;
  name: string;
  email: string;
  avatar?: string;
  /** `owner` is derived from the organization, not from a members entry. */
  role: OrgMemberRole | "owner";
  joinedAt: string | null;
}

export interface OrganizationView {
  id: string;
  name: string;
  myRole: EffectiveOrgRole;
  memberCount: number;
  createdAt: string;
}

export interface OrganizationDetailView extends OrganizationView {
  members: OrgMemberView[];
}

/** A ref that may or may not have been populated. */
type MaybePopulatedUser =
  | Types.ObjectId
  | {
      _id: Types.ObjectId;
      name?: string;
      email?: string;
      avatar?: string;
    };

function toMemberView(
  user: MaybePopulatedUser,
  role: OrgMemberRole | "owner",
  joinedAt: Date | null,
): OrgMemberView | null {
  if (!user) return null;

  const populated = user as {
    _id: Types.ObjectId;
    name?: string;
    email?: string;
    avatar?: string;
  };
  // Unpopulated, or the referenced user was deleted. Either way there is no
  // person to show, and a half-empty row is worse than an absent one.
  if (typeof populated.name !== "string") return null;

  return {
    id: populated._id.toString(),
    name: populated.name,
    email: populated.email ?? "",
    ...(populated.avatar ? { avatar: populated.avatar } : {}),
    role,
    joinedAt: joinedAt ? joinedAt.toISOString() : null,
  };
}

function roleFor(org: OrganizationDocument, userId: string): EffectiveOrgRole | null {
  if (org.owner.toString() === userId) return "owner";
  const entry = org.members.find((m) => m.user.toString() === userId);
  if (!entry) return null;
  return entry.role === "admin" ? "orgAdmin" : "member";
}

/**
 * Admins are managed by the owner. A team admin may manage plain members, but
 * granting admin or demoting / removing another admin needs the owner (or the
 * platform admin), so one admin cannot push their peers out.
 */
function assertCanManageMember(
  org: OrganizationDocument,
  targetUserId: string,
  myOrgRole: EffectiveOrgRole,
  caller: UserDocument,
  newRole?: OrgMemberRole,
): void {
  // A platform admin who also holds a membership keeps that role in myOrgRole.
  if (myOrgRole === "owner" || myOrgRole === "admin" || caller.role === "admin") {
    return;
  }

  const target = org.members.find((m) => m.user.toString() === targetUserId);
  // Not a member: let the caller's 404 handle it rather than leak a 403.
  if (!target) return;

  const isSelf = targetUserId === caller._id.toString();
  const touchesAdmin = target.role === "admin" && !isSelf;
  const grantsAdmin = newRole === "admin" && target.role !== "admin";

  if (touchesAdmin || grantsAdmin) {
    throw AppError.forbidden("Only the organization owner can manage admins");
  }
}

export const organizationService = {
  /** Creates an organization owned by the caller. */
  async create(user: UserDocument, name: string): Promise<OrganizationView> {
    const org = await organizationRepository.create({
      name,
      owner: user._id,
    });

    return {
      id: org._id.toString(),
      name: org.name,
      myRole: "owner",
      // The owner is not a members entry, so an organization of one reports 1.
      memberCount: 1,
      createdAt: org.createdAt.toISOString(),
    };
  },

  /** Every organization the caller belongs to, with their role in each. */
  async listForUser(user: UserDocument): Promise<OrganizationView[]> {
    const orgs = await organizationRepository.findForUser(user._id);
    const userId = user._id.toString();

    return orgs.map((org) => ({
      id: org._id.toString(),
      name: org.name,
      myRole: roleFor(org, userId) ?? "admin",
      memberCount: org.members.length + 1,
      createdAt: org.createdAt.toISOString(),
    }));
  },

  /** One organization with its people, owner listed first. */
  async getDetailed(
    orgId: string,
    myRole: EffectiveOrgRole,
  ): Promise<OrganizationDetailView> {
    const org = await organizationRepository.findByIdPopulated(orgId);
    if (!org) {
      throw AppError.notFound("Organization not found");
    }

    const owner = toMemberView(org.owner, "owner", org.createdAt);
    const members = org.members
      .map((m) => toMemberView(m.user, m.role, m.joinedAt ?? null))
      .filter((m): m is OrgMemberView => m !== null);

    return {
      id: org._id.toString(),
      name: org.name,
      myRole,
      memberCount: org.members.length + 1,
      createdAt: org.createdAt.toISOString(),
      members: owner ? [owner, ...members] : members,
    };
  },

  async rename(orgId: string, name: string): Promise<OrganizationView> {
    const org = await organizationRepository.updateById(orgId, { name });
    if (!org) {
      throw AppError.notFound("Organization not found");
    }

    return {
      id: org._id.toString(),
      name: org.name,
      myRole: "owner",
      memberCount: org.members.length + 1,
      createdAt: org.createdAt.toISOString(),
    };
  },

  /**
   * Deletes a team, detaching its boards and dropping its invitations.
   *
   * Boards survive. A team is a grouping of people, and the work outlives it, so
   * each board becomes personal again and stays with whoever owns it. Team members
   * who reached a board only through the team lose access at that moment, which is
   * the point of deleting the team.
   */
  async remove(orgId: string): Promise<{ invitations: number; boardsDetached: number }> {
    const org = await organizationRepository.findById(orgId);
    if (!org) {
      throw AppError.notFound("Organization not found");
    }

    // Both before the delete, so a failure leaves the team in place and the whole
    // thing retryable rather than half-applied.
    const [invitations, boardsDetached] = await Promise.all([
      // Invitations are meaningless without their team, and leaving them behind
      // would let a token resolve to a dangling ref.
      invitationRepository.deleteForOrg(orgId),
      boardRepository.detachFromOrganization(orgId),
    ]);

    await organizationRepository.deleteById(orgId);

    return { invitations, boardsDetached };
  },

  /**
   * Changes a member's role.
   *
   * The owner is not a members entry, so there is nothing to change for them -
   * reported as 400 rather than 404, because the user exists and the caller's
   * mistake is asking for something the model does not express.
   */
  async setMemberRole(
    org: OrganizationDocument,
    targetUserId: string,
    role: OrgMemberRole,
    myOrgRole: EffectiveOrgRole,
    caller: UserDocument,
  ): Promise<OrganizationDetailView> {
    if (org.owner.toString() === targetUserId) {
      throw AppError.badRequest(
        "The organization owner's role cannot be changed",
      );
    }

    assertCanManageMember(org, targetUserId, myOrgRole, caller, role);

    const updated = await organizationRepository.updateMemberRole(
      org._id,
      targetUserId,
      role,
    );
    if (!updated) {
      throw AppError.notFound("That user is not a member of this organization");
    }

    // A caller changing their own role gets their new role back, not the old one.
    const nextMyRole: EffectiveOrgRole =
      targetUserId === caller._id.toString()
        ? role === "admin"
          ? "orgAdmin"
          : "member"
        : myOrgRole;

    return this.getDetailed(org._id.toString(), nextMyRole);
  },

  /**
   * Removes a member. Also the "leave" path: a member removing themselves is
   * allowed by the route, which is why this cannot simply demand admin.
   */
  async removeMember(
    org: OrganizationDocument,
    targetUserId: string,
    myOrgRole: EffectiveOrgRole,
    caller: UserDocument,
  ): Promise<void> {
    if (org.owner.toString() === targetUserId) {
      throw AppError.badRequest(
        "The organization owner cannot be removed - delete the organization instead",
      );
    }

    assertCanManageMember(org, targetUserId, myOrgRole, caller);

    const updated = await organizationRepository.removeMember(
      org._id,
      targetUserId,
    );
    if (!updated) {
      throw AppError.notFound("That user is not a member of this organization");
    }
  },
};

export default organizationService;
