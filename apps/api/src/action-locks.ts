/** The locks are shared with the worker (section 20a); see @aera/email. */
export {
  ACTION_LOCK_PREFIX,
  createRedisActionLocks,
  membershipLockKey,
  type ActionLocks,
} from '@aera/email';
