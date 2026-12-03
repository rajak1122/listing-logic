const test = require("node:test");
const assert = require("node:assert/strict");

const SyncLock = require("../src/models/SyncLock");

const {
  acquireSyncLock,
  renewSyncLock,
  releaseSyncLock,
  DEFAULT_LEASE_MS,
} = require("../src/services/syncLockService");

const LOCK_KEY = "listinglogic-full-ipo-sync";

// Temporarily replace MongoDB model methods for isolated unit tests.
const stubModel = (t, overrides) => {
  const originalMethods = {};

  for (const [method, replacement] of Object.entries(overrides)) {
    originalMethods[method] = SyncLock[method];
    SyncLock[method] = replacement;
  }

  t.after(() => {
    for (const [method, original] of Object.entries(originalMethods)) {
      SyncLock[method] = original;
    }
  });
};

// 1. Successful lock acquisition.
test("Lock: acquire returns ownership token when lock is available", async (t) => {
  let capturedOwnerToken;

  stubModel(t, {
    init: async () => {},

    findOneAndUpdate: async (filter, update, options) => {
      assert.equal(filter.lockKey, LOCK_KEY);
      assert.ok(filter.expiresAt.$lte instanceof Date);
      assert.equal(options.upsert, true);

      capturedOwnerToken = update.$set.ownerToken;

      return {
        ownerToken: capturedOwnerToken,
      };
    },
  });

  const lock = await acquireSyncLock();

  assert.ok(lock);
  assert.equal(lock.lockKey, LOCK_KEY);
  assert.equal(lock.ownerToken, capturedOwnerToken);
});

// 2. Active lock must not be acquired by another instance.
test("Lock: acquisition returns null when another instance owns the lock", async (t) => {
  stubModel(t, {
    init: async () => {},

    findOneAndUpdate: async () => {
      const error = new Error("Duplicate lock key");
      error.code = 11000;
      throw error;
    },
  });

  const lock = await acquireSyncLock();

  assert.equal(lock, null);
});

// 3. Only a valid owner can renew its lease.
test("Lock: valid owner can renew an active lease", async (t) => {
  let capturedFilter;
  let capturedUpdate;

  stubModel(t, {
    updateOne: async (filter, update) => {
      capturedFilter = filter;
      capturedUpdate = update;

      return { matchedCount: 1 };
    },
  });

  const lock = {
    lockKey: LOCK_KEY,
    ownerToken: "valid-owner-token",
  };

  const renewed = await renewSyncLock(lock);

  assert.equal(renewed, true);
  assert.equal(capturedFilter.lockKey, LOCK_KEY);
  assert.equal(capturedFilter.ownerToken, lock.ownerToken);
  assert.ok(capturedFilter.expiresAt.$gt instanceof Date);

  const heartbeatAt = capturedUpdate.$set.heartbeatAt;
  const expiresAt = capturedUpdate.$set.expiresAt;

  assert.equal(
    expiresAt.getTime() - heartbeatAt.getTime(),
    DEFAULT_LEASE_MS,
  );
});

// 4. Expired lock must not be renewed.
test("Lock: expired lease cannot be renewed", async (t) => {
  let capturedFilter;

  stubModel(t, {
    updateOne: async (filter) => {
      capturedFilter = filter;

      return { matchedCount: 0 };
    },
  });

  const renewed = await renewSyncLock({
    lockKey: LOCK_KEY,
    ownerToken: "expired-owner-token",
  });

  assert.equal(renewed, false);
  assert.ok(capturedFilter.expiresAt.$gt instanceof Date);
});

// 5. Lock release must be restricted to the correct owner.
test("Lock: release deletes only the matching owner's lock", async (t) => {
  let capturedFilter;

  stubModel(t, {
    deleteOne: async (filter) => {
      capturedFilter = filter;

      return { deletedCount: 1 };
    },
  });

  const lock = {
    lockKey: LOCK_KEY,
    ownerToken: "correct-owner-token",
  };

  await releaseSyncLock(lock);

  assert.equal(capturedFilter.lockKey, LOCK_KEY);
  assert.equal(capturedFilter.ownerToken, lock.ownerToken);
});

// 6. Invalid lock details must not trigger database operations.
test("Lock: invalid ownership details are rejected", async (t) => {
  let databaseCalled = false;

  stubModel(t, {
    updateOne: async () => {
      databaseCalled = true;
    },

    deleteOne: async () => {
      databaseCalled = true;
    },
  });

  const renewed = await renewSyncLock(null);
  await releaseSyncLock(null);

  assert.equal(renewed, false);
  assert.equal(databaseCalled, false);
});