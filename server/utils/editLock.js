const { can } = require('./roles');
/**
 * The edit lock (#48): who may change or delete a model. An account with "Change any
 * model" may change every model; one with "Change their own models" only the models
 * its own account added (models.user_id). A model with no owner (its account was
 * deleted, or nobody was logged in when it came in) needs "Change any model". Deleting
 * works the same way with the two delete permissions. Guests change nothing.
 * public/js/components.js has the same rules as UI.canEditModel and UI.canDeleteModel,
 * so the page only shows what the server allows.
 */
function ownsModel(user, model) {
  return model.user_id != null && user.id != null && Number(model.user_id) === Number(user.id);
}

function canEditModel(user, model) {
  if (!user || !model) return false;
  if (can(user, 'editAnyModel')) return true;
  return can(user, 'editOwnModels') && ownsModel(user, model);
}

function canDeleteModel(user, model) {
  if (!user || !model) return false;
  if (can(user, 'deleteAnyModel')) return true;
  return can(user, 'deleteOwnModels') && ownsModel(user, model);
}

module.exports = { canEditModel, canDeleteModel };
