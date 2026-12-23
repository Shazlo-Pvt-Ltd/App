import { phoneLine, placeLine, streetLine } from '../domain/addressLines';

const address = {
  line1: '12 Satellite Road',
  line2: null,
  landmark: 'near Iscon Mall',
  city: 'Ahmedabad',
  state: 'Gujarat',
  pincode: '380015',
  phone: '+919876543210',
};

describe('how an address reads', () => {
  it('joins the street with the area and landmark that are given', () => {
    expect(streetLine(address)).toBe('12 Satellite Road, near Iscon Mall');
    expect(streetLine({ ...address, line2: 'Bodakdev', landmark: '' })).toBe('12 Satellite Road, Bodakdev');
    expect(streetLine({ ...address, line2: '  ', landmark: null })).toBe('12 Satellite Road');
  });

  it('puts city, state and pincode on the second line', () => {
    expect(placeLine(address)).toBe('Ahmedabad, Gujarat 380015');
  });

  it('spaces an Indian mobile number, and shows any other number as Core has it', () => {
    expect(phoneLine('+919876543210')).toBe('+91 98765 43210');
    expect(phoneLine('+14155550172')).toBe('+14155550172');
  });
});
