import { deliveryLine } from '../address';

const address = { line1: '12 Satellite Road', line2: '', city: 'Ahmedabad', pincode: '380015' };

describe('deliveryLine', () => {
  it('reads as the design draws it: street, city and pincode', () => {
    expect(deliveryLine(address)).toBe('12 Satellite Road, Ahmedabad 380015');
  });

  it('puts the second street line after the first, and skips a blank one', () => {
    expect(deliveryLine({ ...address, line2: 'Bodakdev' })).toBe('12 Satellite Road, Bodakdev, Ahmedabad 380015');
    expect(deliveryLine({ ...address, line2: '  ' })).toBe('12 Satellite Road, Ahmedabad 380015');
  });
});
