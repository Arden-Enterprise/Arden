/** Filter order, which is also the list order: actionable invitations first. */
export const invitationFilters = ["ALL", "PENDING", "ACCEPTED", "EXPIRED", "REVOKED"];
/** A pending invitation past its expiry is shown as expired even before the server marks it. */
export function invitationState(invitation, now) {
    if (invitation.status === "PENDING")
        return new Date(invitation.expiresAt).getTime() > now ? "PENDING" : "EXPIRED";
    return invitation.status === "ACCEPTED" || invitation.status === "EXPIRED" ? invitation.status : "REVOKED";
}
export function countInvitations(invitations, now) {
    const counts = { ALL: invitations.length, PENDING: 0, ACCEPTED: 0, EXPIRED: 0, REVOKED: 0 };
    for (const invitation of invitations)
        counts[invitationState(invitation, now)] += 1;
    return counts;
}
export function visibleInvitations(invitations, filter, now) {
    return invitations.filter((item) => filter === "ALL" || invitationState(item, now) === filter)
        .sort((left, right) => invitationFilters.indexOf(invitationState(left, now)) - invitationFilters.indexOf(invitationState(right, now)));
}
