import { ReservationModel } from "../../models/Reservation.model.js";
import { ResourceModel } from "../../models/Resource.model.js";
import { STARTER_RESOURCES, seedStarterResources } from "../seed.service.js";

const NAMES = STARTER_RESOURCES.map((r): string => r.name);

describe("seedStarterResources", (): void => {
  it("adds every starter resource to an empty database", async (): Promise<void> => {
    await expect(seedStarterResources()).resolves.toEqual({
      created: NAMES,
      existing: [],
    });

    const stored = await ResourceModel.find()
      .select("-_id name type location isAvailable")
      .lean()
      .exec();
    expect(stored).toEqual(STARTER_RESOURCES);
  });

  it("changes nothing when rerun, keeping edited resources and reservations", async (): Promise<void> => {
    await seedStarterResources();
    const edited = await ResourceModel.findOneAndUpdate(
      { name: STARTER_RESOURCES[0]?.name ?? "" },
      { $set: { location: "Moved", isAvailable: false } },
      { returnDocument: "after" },
    )
      .orFail()
      .lean()
      .exec();
    await ReservationModel.create({
      resourceId: edited._id,
      userId: "student-001",
      startTime: new Date("2030-01-01T10:00:00Z"),
      endTime: new Date("2030-01-01T11:00:00Z"),
      status: "PENDING",
    });
    const before = {
      resources: await ResourceModel.find().lean().exec(),
      reservations: await ReservationModel.find().lean().exec(),
    };

    await expect(seedStarterResources()).resolves.toEqual({
      created: [],
      existing: NAMES,
    });

    expect({
      resources: await ResourceModel.find().lean().exec(),
      reservations: await ReservationModel.find().lean().exec(),
    }).toEqual(before);
  });
});
