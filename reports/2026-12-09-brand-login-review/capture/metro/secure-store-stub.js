// screenshots only: in-page token store
const g = globalThis;
const ls = () => g.localStorage;
module.exports = {
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 0,
  getItemAsync: async (k) => ls().getItem('ss_' + k),
  setItemAsync: async (k, v) => ls().setItem('ss_' + k, v),
  deleteItemAsync: async (k) => ls().removeItem('ss_' + k),
};
