/**
 * The department that owns and reviews a draft, as shown to the author. A server that reports the member's
 * primary department (decision 0014) derives it, so that value wins; an older server still uses the stored choice.
 */
export function ownerDepartment(primaryDepartmentId, storedResponsibleDepartmentId) {
    return primaryDepartmentId === undefined
        ? { derived: false, departmentId: storedResponsibleDepartmentId }
        : { derived: true, departmentId: primaryDepartmentId };
}
/** The primary department that derives a draft's owner; Root chooses its own, so nothing is derived (decision 0041). */
export function ownerPrimaryDepartment(options, chooseResponsibleDepartment) {
    return chooseResponsibleDepartment ? undefined : options?.primaryDepartmentId;
}
