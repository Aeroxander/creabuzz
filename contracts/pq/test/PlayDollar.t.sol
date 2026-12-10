// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {PqBase} from "./PqBase.sol";
import {PQAccount} from "../src/PQAccount.sol";

/// A token that takes more from the sender than the amount it is asked to move.
contract FeeToken {
    mapping(address => uint256) public balanceOf;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        balanceOf[msg.sender] -= amount + 1; // one extra unit goes missing
        balanceOf[to] += amount;
        return true;
    }
}

/// A token that answers `false` instead of reverting.
contract FalseToken {
    function balanceOf(address) external pure returns (uint256) {
        return 1_000_000_000;
    }

    function transfer(address, uint256) external pure returns (bool) {
        return false;
    }
}

/// A token whose transfer returns nothing and does move the amount (some real tokens do).
contract SilentToken {
    mapping(address => uint256) public balanceOf;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function transfer(address to, uint256 amount) external {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
    }
}

/// The account holds the pot's play dollar (6 decimals): payments and withdrawals move exactly the amount.
contract PlayDollarTest is PqBase {
    bytes32 internal constant G1 = keccak256("grant one");

    function _withdrawSig(address token, address to, uint256 amount, uint48 dl) internal returns (bytes memory) {
        return _ownerSig("withdraw", _plus(_plus(_plus(_d(dl), "token", _a(token)), "to", _a(to)), "amount", _u(amount)));
    }

    function checkBuilt(string calldata path) external view {
        _requirePlayDollarBuild(path);
    }

    function test_aMissingPlayDollarBuildIsExplainedInPlainWords() public {
        vm.expectRevert(bytes(PLAY_DOLLAR_NOT_BUILT));
        this.checkBuilt("out/PlayDollar.sol/NoSuchBuild.json");
        // and the build that is there is accepted
        this.checkBuilt(PLAY_DOLLAR_ARTIFACT);
    }

    function test_theAccountHoldsThePotsPlayDollar() public view {
        assertEq(dollar.decimals(), 6);
        assertEq(_bal(address(account)), FUNDED);
        assertEq(dollar.totalSupply(), FUNDED);
    }

    function test_pay_movesExactlyTheAmountAndNothingElse() public {
        _stdGrant(G1);
        uint256 supply = dollar.totalSupply();
        _pay(G1, SHOP, 12_345_678);
        assertEq(_bal(SHOP), 12_345_678);
        assertEq(_bal(address(account)), FUNDED - 12_345_678);
        assertEq(dollar.totalSupply(), supply, "nothing was minted or burned");
        assertEq(_bal(STRANGER), 0);
    }

    function test_withdraw_movesExactlyTheAmountAndNothingElse() public {
        uint48 dl = _deadline();
        bytes memory sig = _withdrawSig(address(dollar), FOUNDER, 333_333_333, dl);
        uint256 supply = dollar.totalSupply();
        account.withdraw(address(dollar), FOUNDER, 333_333_333, dl, owner.ex, sig);
        assertEq(_bal(FOUNDER), 333_333_333);
        assertEq(_bal(address(account)), FUNDED - 333_333_333);
        assertEq(dollar.totalSupply(), supply);
    }

    function test_withdraw_moreThanTheAccountHoldsFails() public {
        uint48 dl = _deadline();
        bytes memory sig = _withdrawSig(address(dollar), FOUNDER, uint256(FUNDED) + 1, dl);
        vm.expectRevert(PQAccount.TransferFailed.selector);
        account.withdraw(address(dollar), FOUNDER, uint256(FUNDED) + 1, dl, owner.ex, sig);
        assertEq(_bal(address(account)), FUNDED);
        assertEq(account.ownerNonce(), 0, "a failed withdrawal spends no authorization");
    }

    function test_theAccountNeverHoldsOrTakesTheChainsOwnCoin() public {
        // no function, receive or fallback: a plain send fails
        vm.deal(address(this), 1 ether);
        (bool ok,) = address(account).call{value: 1 ether}("");
        assertFalse(ok);
        assertEq(address(account).balance, 0);
    }

    function test_aTokenThatTakesAFeeIsRefused() public {
        FeeToken fee = new FeeToken();
        fee.mint(address(account), 1000);
        uint48 dl = _deadline();
        bytes memory sig = _withdrawSig(address(fee), FOUNDER, 100, dl);
        vm.expectRevert(PQAccount.TransferFailed.selector);
        account.withdraw(address(fee), FOUNDER, 100, dl, owner.ex, sig);
        assertEq(fee.balanceOf(address(account)), 1000);
    }

    function test_aTokenThatAnswersFalseIsRefused() public {
        FalseToken no = new FalseToken();
        uint48 dl = _deadline();
        bytes memory sig = _withdrawSig(address(no), FOUNDER, 100, dl);
        vm.expectRevert(PQAccount.TransferFailed.selector);
        account.withdraw(address(no), FOUNDER, 100, dl, owner.ex, sig);
    }

    function test_aTokenThatAnswersNothingButMovesTheAmountIsAccepted() public {
        SilentToken silent = new SilentToken();
        silent.mint(address(account), 1000);
        uint48 dl = _deadline();
        bytes memory sig = _withdrawSig(address(silent), FOUNDER, 100, dl);
        account.withdraw(address(silent), FOUNDER, 100, dl, owner.ex, sig);
        assertEq(silent.balanceOf(FOUNDER), 100);
        assertEq(silent.balanceOf(address(account)), 900);
    }

    function test_aTokenThatIsNoContractIsRefused() public {
        uint48 dl = _deadline();
        bytes memory sig = _withdrawSig(address(0xdead), FOUNDER, 100, dl);
        vm.expectRevert(PQAccount.TransferFailed.selector);
        account.withdraw(address(0xdead), FOUNDER, 100, dl, owner.ex, sig);
    }
}
