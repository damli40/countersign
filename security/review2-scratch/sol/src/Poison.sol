// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;
// Review 2 fork-only test resolvers. Deployed on the local anvil fork only.
error OffchainLookup(address sender, string[] urls, bytes callData, bytes4 callbackFunction, bytes extraData);

// A resolver that asks for an off-chain lookup (EIP-3668) on every query.
contract OffchainPoison {
    function supportsInterface(bytes4) external pure returns (bool) { return true; }
    function resolve(bytes calldata, bytes calldata data) external view returns (bytes memory) {
        string[] memory urls = new string[](1); urls[0] = "https://example.invalid/{sender}/{data}.json";
        revert OffchainLookup(address(this), urls, data, this.cb.selector, "");
    }
    function addr(bytes32) external view returns (address) {
        string[] memory urls = new string[](1); urls[0] = "https://example.invalid/{sender}/{data}.json";
        revert OffchainLookup(address(this), urls, "", this.cb.selector, "");
    }
    function cb(bytes calldata, bytes calldata) external pure returns (bytes memory) { return ""; }
}

// A resolver that answers addr() with two words: the first is `a`, the second is `b`.
contract TwoWords {
    address public a; address public b;
    constructor(address a_, address b_) { a = a_; b = b_; }
    function supportsInterface(bytes4) external pure returns (bool) { return true; }
    function resolve(bytes calldata, bytes calldata) external view returns (bytes memory) { return abi.encode(a, b); }
    function addr(bytes32) external view returns (bytes memory) { return abi.encode(a, b); }
}

// A resolver that reverts with a plain string.
contract Reverter {
    function supportsInterface(bytes4) external pure returns (bool) { return true; }
    function resolve(bytes calldata, bytes calldata) external pure returns (bytes memory) { revert("nope"); }
    function addr(bytes32) external pure returns (address) { revert("nope"); }
}
