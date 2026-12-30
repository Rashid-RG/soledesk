import type { OperatorAccount, StoreSettings } from '../types/pos';
import { isStarterDefaultPin, matchesPin, newPinError, protectPin } from './pinCrypto';

export function isStarter(op: OperatorAccount) {
  return isStarterDefaultPin(op.pin, op.id);
}

// Legacy setup edited op-mgr. Never confer ownership on an unchanged demo credential.
export function resolveOwner(settings: StoreSettings) {
  const managers = settings.operators.filter(op => op.role === 'manager' && !isStarter(op));
  if (settings.ownerOperatorId) return managers.find(op => op.id === settings.ownerOperatorId);
  return managers.find(op => op.id === 'op-mgr') ?? (managers.length === 1 ? managers[0] : undefined);
}

export function canSignIn(op: OperatorAccount, settings: StoreSettings) {
  return !isStarter(op) && (op.role === 'manager' || op.role === 'cashier') &&
    (!op.assignedStoreId || op.assignedStoreId === settings.activeStoreId ||
      (op.role === 'manager' && op.id === settings.ownerOperatorId));
}

export async function prepareOperator(settings: StoreSettings, input: OperatorAccount, pin: string) {
  const existing = settings.operators.find(op => op.id === input.id);
  if (!input.name.trim() || !['cashier', 'manager'].includes(input.role)) throw new Error('Check the name and role.');
  if (input.id === settings.ownerOperatorId && input.role !== 'manager') {
    throw new Error('The owner must remain a manager.');
  }
  if (settings.network && input.assignedStoreId!==settings.activeStoreId)
    throw Error('Create this account on the assigned register.');
  if (!settings.stores.some(store => store.id === input.assignedStoreId && store.active)) {
    throw new Error('Select an active branch.');
  }
  if (!pin && existing && !isStarter(existing)) return { ...input, name: input.name.trim(), pin: existing.pin };
  const error = newPinError(pin);
  if (error) throw new Error(error);
  for (const other of settings.operators) {
    if (other.id !== input.id && await matchesPin(other.pin, pin)) throw new Error('Choose another staff PIN.');
  }
  return { ...input, name: input.name.trim(), pin: await protectPin(pin) };
}

// Credentials and the authenticated identity are local to the register.
export function sharedSettings(settings: StoreSettings) {
  const { operators, activeOperatorId, ownerOperatorId, requirePinLogin, setupCompleted, ...business } = settings;
  return business;
}

export function withLocalStaff(incoming: StoreSettings, local: StoreSettings): StoreSettings {
  return {
    ...incoming, operators: local.operators, ownerOperatorId: local.ownerOperatorId,
    activeOperatorId: local.activeOperatorId, requirePinLogin: true, setupCompleted: true,
  };
}
