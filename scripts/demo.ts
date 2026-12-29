import { DomainError } from '../src/domain/errors.ts';
import { InventoryCore } from '../src/domain/inventory.ts';
import { formatMoney } from '../src/domain/money.ts';

function runDemo(): void {
  const core = new InventoryCore();
  const now = Date.now();

  const tier = core.addTier({
    id: 'tier_demo',
    name: 'Capstone Keynote Pass',
    priceCents: 6500,
    capacity: 3,
  });

  console.log('=== Passlingo Capstone — Build 1 Domain Core Demo ===');
  console.log(
    `Tier created: ${tier.name} | Price: ${formatMoney(tier.priceCents)} | Capacity: ${tier.capacity}`,
  );

  // 1. Ada books 2 of 3 seats
  const ada = core.book(tier.id, 'Ada Okafor', 2, now);
  console.log(
    `\n1. Ada booked ${ada.quantity} seats -> Ref: ${ada.reference} | Total: ${formatMoney(ada.totalCents)} | Seats left: ${core.getTier(tier.id)?.available}`,
  );

  // 2. Bayo tries to book 2 when only 1 seat remains
  try {
    core.book(tier.id, 'Bayo Adeyemi', 2, now + 1000);
  } catch (err) {
    if (err instanceof DomainError) {
      console.log(`2. Bayo refused for 2 seats -> ${err.code}: ${err.message}`);
    } else {
      throw err;
    }
  }

  // 3. Last seat is claimed -> tier is now sold out
  const chidi = core.book(tier.id, 'Chidi Nwosu', 1, now + 2000);
  console.log(
    `3. Chidi booked last seat -> Ref: ${chidi.reference} | Seats left: ${core.getTier(tier.id)?.available}`,
  );

  // Attempting one more booking triggers SOLD_OUT
  try {
    core.book(tier.id, 'Damilola Eze', 1, now + 3000);
  } catch (err) {
    if (err instanceof DomainError) {
      console.log(`   Extra buyer blocked -> ${err.code}: ${err.message}`);
    } else {
      throw err;
    }
  }

  // 4. Two people join the FIFO waitlist
  const wl1 = core.joinWaitlist(tier.id, 'Zainab Bello', 1, now + 4000);
  const wl2 = core.joinWaitlist(tier.id, 'Emeka Obi', 1, now + 5000);
  console.log(`\n4. Waitlist joined (FIFO):`);
  console.log(`   #1 ${wl1.attendeeName} (${wl1.id})`);
  console.log(`   #2 ${wl2.attendeeName} (${wl2.id})`);

  // 5. Fast O(1) lookup by reference
  const found = core.findByReference(ada.reference);
  console.log(
    `\n5. Lookup by ref ${ada.reference}: ${found ? `${found.attendeeName} (${found.status})` : 'NOT FOUND'}`,
  );

  // 6. Ada cancels -> seats freed and waitlist shows who is next
  const cancelled = core.cancel(ada.reference, 'CANCELLED');
  console.log(
    `\n6. Ada cancelled (${cancelled.booking.status}) | Seats left: ${core.getTier(tier.id)?.available}`,
  );
  console.log(
    `   Next on FIFO waitlist: ${cancelled.nextWaitlist?.attendeeName ?? 'none'} (${cancelled.nextWaitlist?.id ?? '-'})`,
  );
}

runDemo();
