export function invitationFeedback(error, message) {
    if (error)
        return { role: "alert", className: "auth-message", text: error };
    if (message)
        return { role: "status", className: "auth-message is-success", text: message };
    return null;
}
