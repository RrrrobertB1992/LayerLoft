const { isAdmin } = require('./roles');
/**
 * The edit lock (#48): who may change a model. Admins may change any model; an
 * uploader only the models their own account added (models.user_id). A model with
 * no owner (its account was deleted, or nobody was logged in when it came in) is
 * admin-only. Viewers and guests change nothing. public/js/components.js has the
 * same rule as UI.canEditModel, so the page only shows what the server allows.
 */
function canEditModel(user, model) {
  if (!user || !model) return false;
  if (isAdmin(user)) return true;
  if (user.role === 'viewer') return false;
  return model.user_id != null && user.id != null && Number(model.user_id) === Number(user.id);
}

module.exports = { canEditModel };
