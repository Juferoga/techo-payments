export interface Lease {
  id: string;
  unitId: string;
  unitCode: string;
  buildingName: string;
  tenantUserId: string;
  ownerUserId: string;
  rentAmount: number;
  paymentDay: number;
  startDate: string;
  endDate: string;
}

export interface LeaseDirectory {
  listActiveLeases(): Promise<Lease[]>;
}
