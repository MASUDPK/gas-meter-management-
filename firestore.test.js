const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const { test, before, after, beforeEach } = require("node:test");
const fs = require("node:fs");

let testEnv;
const PROJECT_ID = process.env.GCP_PROJECT || "demo-no-project";
const ALICE_UID = "alice_admin_123";
const BOB_UID = "bob_other_456";

const [emulatorHost, emulatorPortStr] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8085").split(":");
const emulatorPort = parseInt(emulatorPortStr, 10);

function validCustomerPayload(userId, overrides = {}) {
  const now = new Date(Date.now() - 5000);
  return {
    userId,
    flat: "A-8",
    meter: "261617108355",
    name: "RAZAUL",
    mobile: "01711000000",
    previous: 100.0,
    current: 103.0,
    unit: 3.0,
    gasRate: 290.0,
    serviceCharge: 0.0,
    previousDue: 1450.0,
    discount: 0.0,
    lateFee: 0.0,
    bill: 2320.0,
    paid: 0.0,
    due: 2320.0,
    status: "Due",
    readingDate: "2026-09-25",
    remarks: "",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function validMonthlyBillPayload(userId, overrides = {}) {
  return validCustomerPayload(userId, {
    billingMonth: "September 2026",
    ...overrides,
  });
}

function validPaymentPayload(userId, overrides = {}) {
  const now = new Date(Date.now() - 5000);
  return {
    userId,
    flat: "A-8",
    customer: "RAZAUL",
    amount: 2320.0,
    date: "2026-09-28",
    billingMonth: "September 2026",
    method: "Cash",
    remarks: "Full payment",
    clientTimestamp: 1759046400000,
    createdAt: now,
    ...overrides,
  };
}

function validExpensePayload(userId, overrides = {}) {
  const now = new Date(Date.now() - 5000);
  return {
    userId,
    title: "Gas Riser Valve Repair",
    category: "Maintenance",
    amount: 1200.0,
    date: "2026-09-20",
    billingMonth: "September 2026",
    remarks: "Block B line",
    clientTimestamp: 1758355200000,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function validSettingsPayload(userId, overrides = {}) {
  const now = new Date(Date.now() - 5000);
  return {
    userId,
    defaultGasRate: 290.0,
    defaultServiceCharge: 50.0,
    buildingName: "Jamila Bhavan-1",
    buildingAddress: "Model City, Mouchak, Kaliakair, Gazipur",
    collectorName: "Rezaul Haque",
    updatedAt: now,
    ...overrides,
  };
}

before(async () => {
  const rules = fs.readFileSync("./firestore.rules", "utf8");
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules,
      host: emulatorHost,
      port: emulatorPort,
    },
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

beforeEach(async () => {
  if (testEnv) {
    await testEnv.clearFirestore();
  }
});

test("Unauthenticated user: denied all reads and writes", async () => {
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  await assertFails(unauthDb.collection(`users/${ALICE_UID}/customers`).get());
  await assertFails(unauthDb.collection(`users/${ALICE_UID}/monthly_bills`).get());
  await assertFails(unauthDb.collection(`users/${ALICE_UID}/payments`).get());
  await assertFails(
    unauthDb.collection(`users/${ALICE_UID}/customers`).doc("A-8").set(validCustomerPayload(ALICE_UID))
  );
});

test("Owner: create, partial update, and list customers & monthly_bills succeed", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID, {
    email: "rejaul1722@gmail.com",
    email_verified: true,
  }).firestore();

  const custRef = aliceDb.collection(`users/${ALICE_UID}/customers`).doc("A-8");
  await assertSucceeds(custRef.set(validCustomerPayload(ALICE_UID)));

  // Partial update matching Kotlin updateMap (never touches createdAt, flat, or userId)
  await assertSucceeds(
    custRef.update({
      name: "RAZAUL HAQUE",
      mobile: "01711999999",
      meter: "261617108355",
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  const billRef = aliceDb.collection(`users/${ALICE_UID}/monthly_bills`).doc("A-8_September_2026");
  await assertSucceeds(billRef.set(validMonthlyBillPayload(ALICE_UID)));

  await assertSucceeds(
    billRef.update({
      paid: 2320.0,
      due: 0.0,
      status: "Paid",
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  // List queries matching Kotlin repository .snapshots() calls
  await assertSucceeds(aliceDb.collection(`users/${ALICE_UID}/customers`).get());
  await assertSucceeds(aliceDb.collection(`users/${ALICE_UID}/monthly_bills`).get());
});

test("Owner: create & list payments succeed; update on immutable payment fails", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID, {
    email: "rejaul1722@gmail.com",
    email_verified: true,
  }).firestore();
  const payRef = aliceDb.collection(`users/${ALICE_UID}/payments`).doc("pay_A8_1759046400000");

  await assertSucceeds(payRef.set(validPaymentPayload(ALICE_UID)));
  await assertSucceeds(aliceDb.collection(`users/${ALICE_UID}/payments`).get());

  // Payments are immutable ledger records
  await assertFails(payRef.update({ amount: 1.0 }));
});

test("Cross-user isolation & Admin-only restriction: Bob denied Alice data and non-admin denied own path", async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.collection(`users/${ALICE_UID}/customers`).doc("A-8").set(validCustomerPayload(ALICE_UID));
    await db.collection(`users/${ALICE_UID}/monthly_bills`).doc("A-8_September_2026").set(validMonthlyBillPayload(ALICE_UID));
    await db.collection(`users/${ALICE_UID}/payments`).doc("pay_1").set(validPaymentPayload(ALICE_UID));
  });

  const bobDb = testEnv.authenticatedContext(BOB_UID, {
    email: "random.user@gmail.com",
    email_verified: true,
  }).firestore();
  await assertFails(bobDb.collection(`users/${ALICE_UID}/customers`).get());
  await assertFails(bobDb.collection(`users/${ALICE_UID}/customers`).doc("A-8").get());
  await assertFails(bobDb.collection(`users/${ALICE_UID}/customers`).doc("A-8").update({ name: "Hijacked", updatedAt: new Date(Date.now() - 1000) }));
  await assertFails(bobDb.collection(`users/${ALICE_UID}/monthly_bills`).get());
  await assertFails(bobDb.collection(`users/${ALICE_UID}/payments`).get());

  // Non-admin user cannot read or write even under their own UID path
  await assertFails(bobDb.collection(`users/${BOB_UID}/customers`).get());
  await assertFails(
    bobDb.collection(`users/${BOB_UID}/customers`).doc("A-8").set(validCustomerPayload(BOB_UID))
  );
});

test("Shadow Update & Validation bounds: reject ghost fields, @DocumentId 'id', invalid status, tampered timestamps, and immutable createdAt change", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID, {
    email: "rejaul1722@gmail.com",
    email_verified: true,
  }).firestore();

  // Ghost field / @DocumentId 'id' injection
  await assertFails(
    aliceDb.collection(`users/${ALICE_UID}/customers`).doc("A-2").set(
      validCustomerPayload(ALICE_UID, { flat: "A-2", id: "A-2" })
    )
  );
  await assertFails(
    aliceDb.collection(`users/${ALICE_UID}/customers`).doc("A-2").set(
      validCustomerPayload(ALICE_UID, { flat: "A-2", isAdmin: true })
    )
  );

  // Invalid status enum
  await assertFails(
    aliceDb.collection(`users/${ALICE_UID}/monthly_bills`).doc("A-2_September_2026").set(
      validMonthlyBillPayload(ALICE_UID, { flat: "A-2", status: "UNKNOWN_STATUS" })
    )
  );

  // Tampered future timestamp (> request.time)
  await assertFails(
    aliceDb.collection(`users/${ALICE_UID}/customers`).doc("A-2").set(
      validCustomerPayload(ALICE_UID, { flat: "A-2", createdAt: new Date(Date.now() + 60000) })
    )
  );

  // Negative amount in payment
  await assertFails(
    aliceDb.collection(`users/${ALICE_UID}/payments`).doc("pay_bad").set(
      validPaymentPayload(ALICE_UID, { amount: -50.0 })
    )
  );

  // Attempt to mutate immutable createdAt on existing doc
  await aliceDb.collection(`users/${ALICE_UID}/customers`).doc("A-3").set(
    validCustomerPayload(ALICE_UID, { flat: "A-3" })
  );
  await assertFails(
    aliceDb.collection(`users/${ALICE_UID}/customers`).doc("A-3").update({
      createdAt: new Date(Date.now() - 1000),
      updatedAt: new Date(Date.now() - 1000),
    })
  );
});

test("Admin registry: client writes forbidden; unverified admin email denied", async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx.firestore().collection("admins").doc("real_admin").set({
      email: "rejaul1722@gmail.com",
      role: "admin",
      createdAt: new Date(Date.now() - 5000),
    });
  });

  // Unverified spoofed admin email cannot read another user's admin doc
  const spoofedAdminDb = testEnv.authenticatedContext("spoof_uid", {
    email: "rejaul1722@gmail.com",
    email_verified: false,
  }).firestore();
  await assertFails(spoofedAdminDb.collection("admins").doc("real_admin").get());

  // Verified admin email can read admin doc, cannot write to /admins
  const verifiedAdminDb = testEnv.authenticatedContext("verified_uid", {
    email: "rejaul1722@gmail.com",
    email_verified: true,
  }).firestore();
  await assertSucceeds(verifiedAdminDb.collection("admins").doc("real_admin").get());
  await assertFails(
    verifiedAdminDb.collection("admins").doc("verified_uid").set({
      email: "rejaul1722@gmail.com",
      role: "admin",
      createdAt: new Date(Date.now() - 1000),
    })
  );
  await assertFails(verifiedAdminDb.collection("admins").get());
});

test("Expenses & Settings: verified admin can create/update/list/delete; non-admin & invalid schemas denied", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID, {
    email: "rejaul1722@gmail.com",
    email_verified: true,
  }).firestore();

  const expRef = aliceDb.collection(`users/${ALICE_UID}/expenses`).doc("exp_1");
  await assertSucceeds(expRef.set(validExpensePayload(ALICE_UID)));
  await assertSucceeds(expRef.update({ amount: 1500.0, updatedAt: new Date(Date.now() - 1000) }));
  await assertSucceeds(aliceDb.collection(`users/${ALICE_UID}/expenses`).get());

  // Invalid negative expense rejected
  await assertFails(
    aliceDb.collection(`users/${ALICE_UID}/expenses`).doc("exp_bad").set(
      validExpensePayload(ALICE_UID, { amount: -10 })
    )
  );

  // Settings create/update/list
  const setRef = aliceDb.collection(`users/${ALICE_UID}/settings`).doc("billing_defaults");
  await assertSucceeds(setRef.set(validSettingsPayload(ALICE_UID)));
  await assertSucceeds(setRef.update({ defaultGasRate: 300.0, updatedAt: new Date(Date.now() - 1000) }));
  await assertSucceeds(aliceDb.collection(`users/${ALICE_UID}/settings`).get());

  // Non-admin Bob denied read/write on Alice and Bob expenses/settings
  const bobDb = testEnv.authenticatedContext(BOB_UID, {
    email: "other@gmail.com",
    email_verified: true,
  }).firestore();
  await assertFails(bobDb.collection(`users/${ALICE_UID}/expenses`).get());
  await assertFails(bobDb.collection(`users/${ALICE_UID}/settings`).get());
  await assertFails(bobDb.collection(`users/${BOB_UID}/expenses`).doc("exp_1").set(validExpensePayload(BOB_UID)));
  await assertFails(bobDb.collection(`users/${BOB_UID}/settings`).doc("billing_defaults").set(validSettingsPayload(BOB_UID)));

  // Delete succeeds for verified admin
  await assertSucceeds(expRef.delete());
});
